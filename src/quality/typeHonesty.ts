/**
 * Type-honesty scanner for src/ (v0.4.0): explicit any, TypeScript suppression
 * directives, postfix non-null assertions, and `as unknown as` double casts.
 *
 * @packageDocumentation
 */

import { tokenizeTs } from "../analyzer/tokenizer.js";
import type { Token } from "../analyzer/tokenizer.js";
import type { QualityHit, RepoModel } from "./model.js";

const NON_NULL_FOLLOWERS = new Set([".", "?.", "[", "(", ")", "]", "}", ",", ";", ":", "!", "?"]);
const NON_NULL_PREV_PUNCT = new Set([")", "]"]);
const EXPECT_ERROR_RE = /@ts-expect-error\b(.*)$/;
const SUPPRESS_RE = /@ts-(ignore|nocheck)\b/;

const VALUE_KINDS = new Set(["ident", "string", "number"]);

const PREFIX_KEYWORDS = new Set(["return", "typeof", "await", "void", "case", "yield", "throw", "delete", "in", "of", "do", "else"]);

function canPrecedePostfix(prev: Token | undefined): boolean {
  if (prev === undefined || prev.value === "!") return false;
  if (prev.kind === "ident" && PREFIX_KEYWORDS.has(prev.value)) return false;
  return VALUE_KINDS.has(prev.kind) || NON_NULL_PREV_PUNCT.has(prev.value);
}

function followsPostfix(tokens: readonly Token[], i: number): boolean {
  const next = tokens[i + 1];
  if (next === undefined) return true;
  if (next.kind !== "ident") return NON_NULL_FOLLOWERS.has(next.value);
  return next.value === "as" || next.value === "satisfies" || next.line > (tokens[i]?.line ?? 0);
}

function isPostfixNonNull(tokens: readonly Token[], i: number): boolean {
  return canPrecedePostfix(tokens[i - 1]) && followsPostfix(tokens, i);
}

const ANY_PREFIXES = new Set([":", "as", "<", ",", "|", "&"]);

function isExplicitAny(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  return tok?.kind === "ident" && tok.value === "any" && ANY_PREFIXES.has(tokens[i - 1]?.value ?? "");
}

function isDoubleCast(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  return tok?.kind === "ident" && tok.value === "as" && tokens[i + 1]?.value === "unknown" && tokens[i + 2]?.value === "as";
}

function tokenEscapeDetail(tokens: readonly Token[], i: number): string | null {
  const tok = tokens[i];
  if (tok === undefined) return null;
  if (isExplicitAny(tokens, i)) return "explicit any";
  if (tok.value === "!" && isPostfixNonNull(tokens, i)) return "non-null assertion";
  if (isDoubleCast(tokens, i)) {
    return "double cast (as unknown as)";
  }
  return null;
}

function findTokenEscapes(unit: { readonly file: string; readonly tokens: readonly Token[] }): QualityHit[] {
  const hits: QualityHit[] = [];
  for (let i = 0; i < unit.tokens.length; i += 1) {
    const detail = tokenEscapeDetail(unit.tokens, i);
    if (detail !== null) hits.push({ file: unit.file, line: unit.tokens[i]?.line ?? 1, detail });
  }
  return hits;
}

function suppressionHits(file: string, line: number, text: string): QualityHit[] {
  const hits: QualityHit[] = [];
  const sup = SUPPRESS_RE.exec(text);
  if (sup !== null) hits.push({ file, line, detail: "@ts-" + (sup[1] ?? "") });
  const exp = EXPECT_ERROR_RE.exec(text);
  if (exp !== null && (exp[1] ?? "").replace(/\*\/\s*$/, "").trim().length < 3) {
    hits.push({ file, line, detail: "@ts-expect-error without explanation" });
  }
  return hits;
}

function findSuppressions(file: string, source: string): QualityHit[] {
  const hits: QualityHit[] = [];
  const lines = source.split("\n");
  const commentLines = new Set(tokenizeTs(source).comments.map((c) => c.line));
  for (const line of commentLines) hits.push(...suppressionHits(file, line, lines[line - 1] ?? ""));
  return hits;
}

/** Collect type-honesty findings across src/ modules. */
export function findTypeHonestyIssues(model: RepoModel): QualityHit[] {
  const hits: QualityHit[] = [];
  for (const unit of model.src) {
    hits.push(...findTokenEscapes(unit), ...findSuppressions(unit.file, unit.source));
  }
  return hits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}
