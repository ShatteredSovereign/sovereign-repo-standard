/**
 * Documentation and comment-hygiene scanners (v0.4.0).
 *
 * docs.api-jsdoc: module-header docblocks, JSDoc on exported functions,
 * classes, and interfaces, parrot comments, and stale @param tags.
 * docs.comment-hygiene: commented-out code, untracked TODO/FIXME/HACK
 * comments, and unexplained magic numbers.
 *
 * @packageDocumentation
 */


import type { CommentSpan, Token } from "../analyzer/tokenizer.js";
import { matchDelimiter } from "./model.js";
import type { QualityHit, SourceUnit } from "./model.js";

interface CommentInfo {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly text: string;
  readonly block: boolean;
}

function mergeLineComments(unit: SourceUnit): CommentSpan[] {
  const out: CommentSpan[] = [];
  const lastLines: number[] = [];
  for (const c of unit.comments) {
    const prev = out[out.length - 1];
    const isLine = unit.source.startsWith("//", c.start);
    const adjacent = prev !== undefined && unit.source.startsWith("//", prev.start) && c.line === (lastLines[lastLines.length - 1] ?? -1) + 1;
    if (isLine && adjacent && prev !== undefined) {
      out[out.length - 1] = { line: prev.line, start: prev.start, end: c.end };
      lastLines[lastLines.length - 1] = c.line;
      continue;
    }
    out.push(c);
    lastLines.push(c.line);
  }
  return out;
}

function commentsOf(unit: SourceUnit): CommentInfo[] {
  return mergeLineComments(unit).map((c: CommentSpan) => {
    const text = unit.source.slice(c.start, c.end);
    return { start: c.start, end: c.end, line: c.line, text, block: text.startsWith("/*") };
  });
}

function docBody(text: string): string {
  return text
    .replace(/^\/\*\*?/, "")
    .replace(/\*\/$/, "")
    .split("\n")
    .map((l) => l.replace(/^\s*\/\/\/?/, "").replace(/^\s*\*/, "").trim())
    .join("\n")
    .trim();
}

function hasModuleHeader(unit: SourceUnit, comments: readonly CommentInfo[]): boolean {
  const first = comments[0];
  if (first === undefined || !first.block) return false;
  const before = unit.source.slice(0, first.start).replace(/^#![^\n]*\n/, "");
  return before.trim().length === 0;
}

const DOC_KINDS = new Set(["function", "class", "interface"]);

interface ExportedDecl {
  readonly kind: string;
  readonly name: string;
  readonly start: number;
  readonly index: number;
}

function skipModifiers(tokens: readonly Token[], j: number): number {
  let k = j;
  if (tokens[k]?.value === "default") k += 1;
  if (tokens[k]?.value === "async") k += 1;
  return k;
}

function exportedDeclAt(tokens: readonly Token[], i: number): ExportedDecl | null {
  if (tokens[i]?.kind !== "ident" || tokens[i]?.value !== "export") return null;
  const j = skipModifiers(tokens, i + 1);
  const kind = tokens[j]?.value ?? "";
  if (!DOC_KINDS.has(kind)) return null;
  const nameTok = tokens[j + 1];
  const name = nameTok?.kind === "ident" ? nameTok.value : "default";
  return { kind, name, start: tokens[i]?.start ?? 0, index: j };
}

function precedingDoc(unit: SourceUnit, comments: readonly CommentInfo[], declStart: number): CommentInfo | null {
  let best: CommentInfo | null = null;
  for (const c of comments) {
    if (c.end > declStart) break;
    best = c;
  }
  if (best === null || !best.text.startsWith("/**")) return null;
  return unit.source.slice(best.end, declStart).trim().length === 0 ? best : null;
}

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0)
    .map((w) => w.toLowerCase());
}

const PARROT_FILLER = new Set(["the", "a", "an", "this", "to", "of", "for"]);

function isParrot(doc: string, name: string): boolean {
  const body = docBody(doc);
  if (body.includes("@")) return false;
  const textWords = words(body.replace(/[.!]$/, ""));
  if (textWords.length === 0) return false;
  const nameWords = new Set(words(name));
  return textWords.every((w) => nameWords.has(w) || PARROT_FILLER.has(w));
}

function paramListBounds(tokens: readonly Token[], declIndex: number): { readonly open: number; readonly close: number } | null {
  let j = declIndex;
  while (j < tokens.length && !["(", "{", ";"].includes(tokens[j]?.value ?? "")) j += 1;
  if (tokens[j]?.value !== "(") return null;
  const close = matchDelimiter(tokens, j) - 1;
  return { open: j, close };
}

const PARAM_MODIFIERS = new Set(["readonly", "public", "private", "protected", "..."]);

function paramNameOf(group: readonly Token[]): string | null {
  const first = group.find((t) => !PARAM_MODIFIERS.has(t.value));
  return first?.kind === "ident" ? first.value : null;
}

/** Parameter names of the function declared at declIndex, or null when they cannot be read reliably. */
function functionParams(tokens: readonly Token[], declIndex: number): Set<string> | null {
  const bounds = paramListBounds(tokens, declIndex);
  if (bounds === null) return null;
  const groups = splitTopLevel(tokens.slice(bounds.open + 1, bounds.close));
  const names = new Set<string>();
  for (const g of groups.filter((x) => x.length > 0)) {
    const name = paramNameOf(g);
    if (name === null) return null;
    names.add(name);
  }
  return names;
}

const OPEN_GROUP = new Set(["(", "[", "{", "<"]);

function groupDelta(value: string): number {
  if (OPEN_GROUP.has(value)) return 1;
  return CLOSE_GROUP.has(value) ? -1 : 0;
}
const CLOSE_GROUP = new Set([")", "]", "}", ">"]);

function splitTopLevel(inner: readonly Token[]): Token[][] {
  const out: Token[][] = [[]];
  let depth = 0;
  for (const t of inner) {
    depth += groupDelta(t.value);
    if (t.value === "," && depth === 0) out.push([]);
    else if (t.value !== "," || depth !== 0) out[out.length - 1]?.push(t);
  }
  return out;
}

const PARAM_RE = /@param\s+(?:\{[^}]*\}\s+)?\[?([A-Za-z_$][\w$]*)/g;

function staleParamHits(unit: SourceUnit, doc: CommentInfo, declIndex: number, name: string): QualityHit[] {
  const params = functionParams(tokens(unit), declIndex);
  if (params === null) return [];
  const hits: QualityHit[] = [];
  for (const m of doc.text.matchAll(PARAM_RE)) {
    const p = m[1] ?? "";
    if (!params.has(p)) hits.push({ file: unit.file, line: doc.line, detail: "stale @param " + p + " on " + name });
  }
  return hits;
}

const tokenCache = new WeakMap<SourceUnit, readonly Token[]>();
function tokens(unit: SourceUnit): readonly Token[] {
  const cached = tokenCache.get(unit);
  if (cached !== undefined) return cached;
  tokenCache.set(unit, unit.tokens);
  return unit.tokens;
}

function declDocHits(unit: SourceUnit, comments: readonly CommentInfo[], i: number): QualityHit[] {
  const decl = exportedDeclAt(unit.tokens, i);
  if (decl === null) return [];
  const doc = precedingDoc(unit, comments, decl.start);
  if (doc === null) {
    return [{ file: unit.file, line: unit.tokens[i]?.line ?? 1, detail: "exported " + decl.kind + " " + decl.name + " lacks JSDoc" }];
  }
  const hits: QualityHit[] = [];
  if (isParrot(doc.text, decl.name)) hits.push({ file: unit.file, line: doc.line, detail: "parrot JSDoc on " + decl.name });
  if (decl.kind === "function") hits.push(...staleParamHits(unit, doc, decl.index, decl.name));
  return hits;
}

function exportDocHits(unit: SourceUnit, comments: readonly CommentInfo[]): QualityHit[] {
  return unit.tokens.flatMap((_, i) => declDocHits(unit, comments, i));
}

/** Collect docs.api-jsdoc findings for src/ modules. */
export function findApiJsdocIssues(units: readonly SourceUnit[]): QualityHit[] {
  const hits: QualityHit[] = [];
  for (const unit of units) {
    const comments = commentsOf(unit);
    if (!hasModuleHeader(unit, comments)) hits.push({ file: unit.file, line: 1, detail: "missing module-header docblock" });
    hits.push(...exportDocHits(unit, comments));
  }
  return hits;
}

const CODE_COMMENT_RES = [
  /^(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=/,
  /^(?:import|export)\s+.*\bfrom\b/,
  /^(?:return|throw)\s+.+;$/,
  /^(?:if|for|while|switch)\s*\(.*\)\s*\{$/,
  /^[A-Za-z_$][\w$.]*\(.*\);$/,
  /^[A-Za-z_$][\w$.]*\s*=\s*[^=].*;$/,
  /^[}\])]+;?$/,
];

function commentedCodeLines(comment: CommentInfo): number {
  const lines = docBody(comment.text).split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  return lines.filter((l) => CODE_COMMENT_RES.some((re) => re.test(l))).length;
}

const TICKET_RE = /#\d+|\b[A-Z][A-Z0-9]+-\d+\b|https?:\/\/\S+/;

const MARKER_LEAD_RE = /^(?:TODO|FIXME|HACK|XXX)\b/;

function commentMarkerHit(comment: CommentInfo): boolean {
  const body = docBody(comment.text);
  const lines = body.split("\n").map((l) => l.trim());
  return lines.some((l) => MARKER_LEAD_RE.test(l) && !TICKET_RE.test(l));
}

const TRIVIAL_NUMBERS = new Set(["0", "1", "2", "10", "100", "1000"]);
const SMALL_INTEGER_MAX = 16;
const SLICE_LIKE = new Set(["slice", "substring", "substr", "padStart", "padEnd"]);

function isTrivialNumber(value: string): boolean {
  if (TRIVIAL_NUMBERS.has(value) || /^0[xXbBoO]/.test(value)) return true;
  const n = Number(value);
  return Number.isInteger(n) && Math.abs(n) <= SMALL_INTEGER_MAX;
}

function isSliceArgument(tokens: readonly Token[], i: number): boolean {
  const prev = tokens[i - 1]?.value;
  if (prev !== "(" && prev !== ",") return false;
  for (let j = i - 1; j >= 0 && j > i - 12; j -= 1) {
    if (tokens[j]?.value !== "(") continue;
    return SLICE_LIKE.has(tokens[j - 1]?.value ?? "") && tokens[j - 2]?.value === ".";
  }
  return false;
}

function isIndexContext(tokens: readonly Token[], i: number): boolean {
  const prev = tokens[i - 1]?.value;
  const next = tokens[i + 1]?.value;
  if (prev === "[" ) return true;
  if (prev === "-" && tokens[i - 2]?.value === "[") return true;
  if (prev === "." ) return true;
  return next === "]" && prev === "[";
}

function inConstDeclaration(tokens: readonly Token[], i: number): boolean {
  for (let j = i - 1; j >= 0 && j > i - 40; j -= 1) {
    const v = tokens[j]?.value;
    if (v === ";" || v === "}") return false;
    if (v === "const" && tokens[j]?.kind === "ident") return true;
  }
  return false;
}

const NAMED_VALUE_PREFIXES = new Set([":", "-"]);

function isUnexplainedMagic(t: readonly Token[], i: number): boolean {
  const value = (t[i]?.value ?? "").replace(/_/g, "").replace(/n$/, "");
  if (isTrivialNumber(value) || NAMED_VALUE_PREFIXES.has(t[i - 1]?.value ?? "")) return false;
  return !(isIndexContext(t, i) || isSliceArgument(t, i) || inConstDeclaration(t, i));
}

function magicNumberHits(unit: SourceUnit): QualityHit[] {
  const hits: QualityHit[] = [];
  const t = unit.tokens;
  for (let i = 0; i < t.length; i += 1) {
    const tok = t[i];
    if (tok?.kind === "number" && isUnexplainedMagic(t, i)) {
      hits.push({ file: unit.file, line: tok.line, detail: "magic number " + tok.value });
    }
  }
  return hits;
}

function commentHits(unit: SourceUnit, c: CommentInfo): QualityHit[] {
  const hits: QualityHit[] = [];
  if (commentedCodeLines(c) >= MIN_COMMENTED_CODE_LINES) hits.push({ file: unit.file, line: c.line, detail: "commented-out code block" });
  if (commentMarkerHit(c)) hits.push({ file: unit.file, line: c.line, detail: "untracked TODO/FIXME/HACK comment" });
  return hits;
}

const MIN_COMMENTED_CODE_LINES = 2;

/** Collect docs.comment-hygiene findings for src/ modules. */
export function findCommentHygieneIssues(units: readonly SourceUnit[]): QualityHit[] {
  return units.flatMap((unit) => [...commentsOf(unit).flatMap((c) => commentHits(unit, c)), ...magicNumberHits(unit)]);
}
