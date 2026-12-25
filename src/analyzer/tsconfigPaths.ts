/**
 * Deterministic tsconfig.json compilerOptions.paths and baseUrl loader for
 * resolving aliased local imports without third-party dependencies.
 *
 * @packageDocumentation
 */

import * as path from "node:path";
import { readRepoFileBounded } from "../fsSafe.js";

/** Parsed single path alias mapping from tsconfig.json. */
export interface PathAliasEntry {
  readonly prefix: string;
  readonly suffix: string;
  readonly hasWildcard: boolean;
  readonly targets: readonly string[];
}

/** Resolved tsconfig path-alias configuration. */
export interface TsconfigPathConfig {
  readonly baseUrl: string;
  readonly entries: readonly PathAliasEntry[];
}

const RESOLVE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

/** Load baseUrl and paths from tsconfig.json if present and valid. */
export function loadTsconfigPaths(rootDir: string, maxFileBytes: number): TsconfigPathConfig | null {
  const read = readRepoFileBounded(rootDir, "tsconfig.json", maxFileBytes);
  if (!read.exists || read.content === null) return null;
  const parsed = parseJsoncObject(read.content);
  if (parsed === null) return null;
  const compilerOptions = parsed["compilerOptions"];
  if (!isPlainObject(compilerOptions)) return null;

  const baseUrl = normalizeBaseUrl(compilerOptions["baseUrl"]);
  const rawPaths = compilerOptions["paths"];
  const entries = isPlainObject(rawPaths) ? parsePathEntries(rawPaths) : [];
  if (entries.length === 0 && baseUrl === "") return null;
  return { baseUrl, entries };
}

/** Return true if spec matches any configured tsconfig path alias or baseUrl pattern. */
export function matchesTsconfigAlias(spec: string, config: TsconfigPathConfig): boolean {
  for (const entry of config.entries) {
    if (matchAliasPattern(spec, entry) !== null) return true;
  }
  return false;
}

/** Resolve an aliased module specifier to a known repository-relative file path. */
export function resolveTsconfigAlias(
  spec: string,
  config: TsconfigPathConfig,
  knownFiles: ReadonlySet<string>,
): string | null {
  for (const entry of config.entries) {
    const captured = matchAliasPattern(spec, entry);
    if (captured === null) continue;
    const hit = resolveAliasTargets(entry.targets, captured, config.baseUrl, knownFiles);
    if (hit !== null) return hit;
  }
  return null;
}

function resolveAliasTargets(
  targets: readonly string[],
  captured: string,
  baseUrl: string,
  knownFiles: ReadonlySet<string>,
): string | null {
  for (const target of targets) {
    const substituted = target.includes("*") ? target.replace("*", captured) : target;
    const combined = baseUrl.length > 0
      ? path.posix.normalize(path.posix.join(baseUrl, substituted))
      : path.posix.normalize(substituted);
    const cleaned = combined.replace(/^\.\//, "");
    const resolved = matchKnownFile(cleaned, knownFiles);
    if (resolved !== null) return resolved;
  }
  return null;
}

function matchKnownFile(candidate: string, knownFiles: ReadonlySet<string>): string | null {
  if (knownFiles.has(candidate)) return candidate;
  const stripped = candidate.replace(/\.[cm]?[jt]sx?$/, "");
  for (const ext of RESOLVE_EXTS) {
    if (knownFiles.has(stripped + ext)) return stripped + ext;
  }
  for (const ext of RESOLVE_EXTS) {
    const idx = path.posix.join(stripped, "index" + ext);
    if (knownFiles.has(idx)) return idx;
  }
  return null;
}

function matchAliasPattern(spec: string, entry: PathAliasEntry): string | null {
  if (!entry.hasWildcard) {
    return spec === entry.prefix ? "" : null;
  }
  if (!spec.startsWith(entry.prefix) || !spec.endsWith(entry.suffix)) return null;
  if (spec.length < entry.prefix.length + entry.suffix.length) return null;
  return spec.slice(entry.prefix.length, spec.length - entry.suffix.length);
}

function parsePathEntries(rawPaths: Record<string, unknown>): PathAliasEntry[] {
  const entries: PathAliasEntry[] = [];
  for (const [pattern, rawTargets] of Object.entries(rawPaths)) {
    const entry = buildPathAliasEntry(pattern, rawTargets);
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

function buildPathAliasEntry(pattern: string, rawTargets: unknown): PathAliasEntry | null {
  if (!Array.isArray(rawTargets)) return null;
  const targets = rawTargets.filter((t): t is string => typeof t === "string" && t.length > 0);
  if (targets.length === 0) return null;
  const starIdx = pattern.indexOf("*");
  const hasWildcard = starIdx !== -1;
  return {
    prefix: hasWildcard ? pattern.slice(0, starIdx) : pattern,
    suffix: hasWildcard ? pattern.slice(starIdx + 1) : "",
    hasWildcard,
    targets,
  };
}

function normalizeBaseUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().split("\\").join("/").replace(/^\.\//, "").replace(/\/+$/, "");
  return cleaned === "." ? "" : cleaned;
}

function parseJsoncObject(raw: string): Record<string, unknown> | null {
  const stripped = stripJsonCommentsAndTrailingCommas(raw);
  try {
    const parsed: unknown = JSON.parse(stripped);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    // intentional-fallback: invalid tsconfig.json skips alias resolution without crashing non-TS repos
    return null;
  }
}

function stripJsonCommentsAndTrailingCommas(raw: string): string {
  const state = { out: "", inString: false, escaped: false };
  let idx = 0;
  while (idx < raw.length) {
    idx += stepJsoncStrip(raw, idx, state);
  }
  return state.out.replace(/,(\s*[}\]])/g, "$1");
}

function stepJsoncStrip(
  raw: string,
  idx: number,
  state: { out: string; inString: boolean; escaped: boolean },
): number {
  const ch = raw[idx] ?? "";
  if (state.inString) {
    state.out += ch;
    const wasEscaped = state.escaped;
    state.escaped = !wasEscaped && ch === "\\";
    if (!wasEscaped && ch === '"') state.inString = false;
    return 1;
  }
  const skip = commentLengthAt(raw, idx, ch, raw[idx + 1]);
  if (skip > 0) return skip;
  if (ch === '"') state.inString = true;
  state.out += ch;
  return 1;
}

function commentLengthAt(raw: string, idx: number, ch: string | undefined, next: string | undefined): number {
  if (ch === "/" && next === "/") {
    const nl = raw.indexOf("\n", idx + 2);
    return nl === -1 ? raw.length - idx : nl - idx;
  }
  if (ch === "/" && next === "*") {
    const end = raw.indexOf("*/", idx + 2);
    return end === -1 ? raw.length - idx : end + 2 - idx;
  }
  return 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
