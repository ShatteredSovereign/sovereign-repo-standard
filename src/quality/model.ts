/**
 * Shared lexical model and token helpers for the v0.4.0 quality wave.
 *
 * Builds one deterministic, bounded view of a repository (src/ modules, tests,
 * package.json entrypoints) on top of the existing zero-dependency tokenizer so
 * every new check reads the same parsed facts instead of re-scanning text.
 *
 * @packageDocumentation
 */

import * as path from "node:path";
import { tokenizeTs } from "../analyzer/tokenizer.js";
import type { CommentSpan, Token } from "../analyzer/tokenizer.js";
import { readRepoFileBounded } from "../fsSafe.js";
import { isProductionSourceFile, rootsOrDefault } from "../sourceRoots.js";
import type { CheckContext } from "../checks/docs.js";

/** One tokenized source or test file. */
export interface SourceUnit {
  readonly file: string;
  readonly source: string;
  readonly tokens: readonly Token[];
  readonly comments: readonly CommentSpan[];
}

/** Role of a src/ module in the dependency direction model. */
export type ModuleRole = "entry" | "cli" | "adapter" | "core";

/** One located quality finding. */
export interface QualityHit {
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

/** Parsed repository facts shared by all v0.4.0 checks. */
export interface RepoModel {
  readonly src: readonly SourceUnit[];
  readonly tests: readonly SourceUnit[];
  readonly pkg: Record<string, unknown> | null;
  readonly entryFiles: ReadonlySet<string>;
  readonly roles: ReadonlyMap<string, ModuleRole>;
}

const CODE_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const DTS_RE = /\.d\.[cm]?ts$/;
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const TEST_DIR_RE = /^(?:test|tests|__tests__)\//;

/** Split a file basename into lowercase words across separators and camelCase. */
export function basenameWords(file: string): string[] {
  const base = path.posix.basename(file).replace(CODE_RE, "");
  return base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+|\s+/)
    .filter((w) => w.length > 0)
    .map((w) => w.toLowerCase());
}

function dirWords(file: string): string[] {
  return path.posix.dirname(file).split("/").flatMap((seg) => basenameWords(`${seg}.ts`));
}

function isAdapterLikeFile(file: string): boolean {
  const words = [...basenameWords(file), ...dirWords(file)];
  return words.some((w) => w === "adapter" || w === "adapters" || w === "formatter" || w === "formatters");
}

function loadUnit(ctx: CheckContext, file: string): SourceUnit | null {
  const res = readRepoFileBounded(ctx.rootDir, file, ctx.maxFileBytes);
  if (!res.exists || res.content === null) return null;
  const lex = tokenizeTs(res.content);
  return { file, source: res.content, tokens: lex.tokens, comments: lex.comments };
}

function readPackageJson(ctx: CheckContext): Record<string, unknown> | null {
  const res = readRepoFileBounded(ctx.rootDir, "package.json", ctx.maxFileBytes);
  if (!res.exists || res.content === null) return null;
  try {
    const parsed: unknown = JSON.parse(res.content);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function childValues(value: object): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : Object.values(value);
}

function collectStrings(value: unknown, out: string[], depth: number): void {
  if (depth > 6) return;
  if (typeof value === "string") out.push(value);
  if (typeof value !== "object" || value === null) return;
  for (const v of childValues(value)) collectStrings(v, out, depth + 1);
}

/** Map a published output path (dist/x.js, out/x.js) back to candidate source paths. */
function sourceCandidates(outputPath: string): string[] {
  const clean = outputPath.replace(/^\.\//, "");
  const stem = clean.replace(CODE_RE, "").replace(/\.d$/, "");
  const parts = stem.split("/");
  const tail = parts.length > 1 && ["dist", "out", "build", "lib"].includes(parts[0] ?? "") ? parts.slice(1).join("/") : stem;
  const exts = [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs"];
  return [...exts.map((e) => `src/${tail}${e}`), ...exts.map((e) => `${tail}${e}`), clean];
}

function resolveEntryFiles(pkg: Record<string, unknown> | null, srcFiles: ReadonlySet<string>): Set<string> {
  const raw: string[] = [];
  for (const key of pkg === null ? [] : ["main", "module", "types", "bin", "exports"]) collectStrings(pkg?.[key], raw, 0);
  const entries = new Set<string>();
  for (const r of raw) {
    const hit = sourceCandidates(r).find((c) => srcFiles.has(c));
    if (hit !== undefined) entries.add(hit);
  }
  for (const fallback of ["src/index.ts", "src/index.js", "index.ts"]) {
    if (srcFiles.has(fallback)) entries.add(fallback);
  }
  return entries;
}

function binTargets(pkg: Record<string, unknown> | null, srcFiles: ReadonlySet<string>): Set<string> {
  const raw: string[] = [];
  if (pkg !== null) collectStrings(pkg.bin, raw, 0);
  const out = new Set<string>();
  for (const r of raw) {
    const hit = sourceCandidates(r).find((c) => srcFiles.has(c));
    if (hit !== undefined) out.add(hit);
  }
  return out;
}

function isCliNamedFile(file: string): boolean {
  const base = file.split("/").pop()?.replace(CODE_RE, "") ?? "";
  return /^(?:cli|bin)$/.test(base) || /^cli(?:Args|Main|Commands|Options|StarLinks)$/.test(base) || /(?:Cli|Bin)$/.test(base);
}

function assignRoles(
  src: readonly SourceUnit[],
  entries: ReadonlySet<string>,
  bins: ReadonlySet<string>,
  extraCli: readonly string[],
): Map<string, ModuleRole> {
  const roles = new Map<string, ModuleRole>();
  const cliSet = new Set(extraCli);
  for (const u of src) {
    if (bins.has(u.file) || cliSet.has(u.file) || isCliNamedFile(u.file)) roles.set(u.file, "cli");
    else if (entries.has(u.file)) roles.set(u.file, "entry");
    else if (isAdapterLikeFile(u.file)) roles.set(u.file, "adapter");
    else roles.set(u.file, "core");
  }
  return roles;
}

/** Build the shared repository model for the v0.4.0 checks. */
export function buildRepoModel(ctx: CheckContext, extraCliFiles: readonly string[]): RepoModel {
  const code = ctx.files.filter((f) => CODE_RE.test(f) && !DTS_RE.test(f)).sort();
  const isTest = (f: string): boolean => TEST_FILE_RE.test(f) || TEST_DIR_RE.test(f);
  const roots = rootsOrDefault(ctx.sourceRoots);
  const srcPaths = code.filter((f) => isProductionSourceFile(f, roots) && !isTest(f));
  const testPaths = code.filter((f) => isTest(f));
  const src = srcPaths.map((f) => loadUnit(ctx, f)).filter((u): u is SourceUnit => u !== null);
  const tests = testPaths.map((f) => loadUnit(ctx, f)).filter((u): u is SourceUnit => u !== null);
  const pkg = readPackageJson(ctx);
  const names = new Set(src.map((u) => u.file));
  const entryFiles = resolveEntryFiles(pkg, names);
  return { src, tests, pkg, entryFiles, roles: assignRoles(src, entryFiles, binTargets(pkg, names), extraCliFiles) };
}

/** Extract the module specifier string value without quotes. */
export function unquote(literal: string): string {
  return literal.length >= 2 ? literal.slice(1, -1) : literal;
}

/** A module reference found in source. */
export interface ModuleRef {
  readonly spec: string;
  readonly line: number;
}

function pushStringRef(refs: ModuleRef[], tok: Token | undefined, line: number): void {
  if (tok?.kind === "string") refs.push({ spec: unquote(tok.value), line });
}

function importRef(tokens: readonly Token[], i: number, refs: ModuleRef[]): void {
  const t = tokens[i];
  const next = tokens[i + 1];
  if (t === undefined || next?.value === ".") return;
  if (next?.kind === "string") pushStringRef(refs, next, t.line);
  else if (next?.value === "(") pushStringRef(refs, tokens[i + 2], t.line);
  else fromRef(tokens, i, refs);
}

function isImportOrExport(value: string): boolean {
  return value === "import" || value === "export";
}

function isFromKeyword(tok: Token): boolean {
  return tok.kind === "ident" && tok.value === "from";
}

function endsClause(tok: Token): boolean {
  return tok.value === ";" || (tok.kind === "ident" && isImportOrExport(tok.value));
}

function fromRef(tokens: readonly Token[], i: number, refs: ModuleRef[]): void {
  const limit = Math.min(tokens.length, i + 80);
  for (let j = i + 1; j < limit; j += 1) {
    const cur = tokens[j];
    if (cur === undefined || endsClause(cur)) return;
    if (isFromKeyword(cur)) return pushStringRef(refs, tokens[j + 1], tokens[i]?.line ?? cur.line);
  }
}

function isRequireCall(tokens: readonly Token[], i: number): boolean {
  return tokens[i]?.value === "require" && tokens[i + 1]?.value === "(" && tokens[i + 2]?.kind === "string";
}

/** Collect static import/export-from, dynamic import(), and require() specifiers. */
export function collectModuleRefs(tokens: readonly Token[]): ModuleRef[] {
  const refs: ModuleRef[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t?.kind !== "ident") continue;
    if (t.value === "import") importRef(tokens, i, refs);
    else if (t.value === "export") fromRef(tokens, i, refs);
    else if (isRequireCall(tokens, i)) pushStringRef(refs, tokens[i + 2], t.line);
  }
  return refs;
}

const RESOLVE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

/** Resolve a relative specifier from one repo file to another repo file, if present. */
export function resolveRelative(fromFile: string, spec: string, known: ReadonlySet<string>): string | null {
  if (!spec.startsWith(".")) return null;
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  if (known.has(joined)) return joined;
  const stem = joined.replace(/\.[cm]?jsx?$/, "");
  for (const ext of RESOLVE_EXTS) {
    if (known.has(stem + ext)) return stem + ext;
    if (known.has(`${stem}/index${ext}`)) return `${stem}/index${ext}`;
  }
  return null;
}

/** Return the index just past the delimiter matching the opener at `open`. */
export function matchDelimiter(tokens: readonly Token[], open: number): number {
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const opener = tokens[open]?.value ?? "";
  const closer = pairs[opener];
  if (closer === undefined) return open + 1;
  let depth = 0;
  for (let i = open; i < tokens.length; i += 1) {
    const v = tokens[i]?.value;
    if (v === opener) depth += 1;
    else if (v === closer) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return tokens.length;
}

/** Format hits as "file:line detail" snippets for messages. */
export function formatHits(hits: readonly { readonly file: string; readonly line: number; readonly detail: string }[], max = 5): string {
  return hits
    .slice(0, max)
    .map((h) => `${h.file}:${String(h.line)} ${h.detail}`.trim())
    .join("; ");
}
