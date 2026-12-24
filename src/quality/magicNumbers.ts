/**
 * Unexplained magic-number detector for `docs.comment-hygiene`.
 *
 * Exempts trivial integers, named `const` declarations, index/slice contexts,
 * object property values, and TypeScript numeric literal union type members.
 *
 * @packageDocumentation
 */

import type { Token } from "../analyzer/tokenizer.js";
import type { QualityHit, SourceUnit } from "./model.js";

const TRIVIAL_NUMBERS = new Set(["0", "1", "2", "10", "100", "1000"]);
const SMALL_INTEGER_MAX = 16;
const SLICE_LIKE = new Set(["slice", "substring", "substr", "padStart", "padEnd"]);
const NAMED_VALUE_PREFIXES = new Set([":", "-"]);
const UNION_STOP = new Set([";", "}", "{", "return"]);
const CONST_SCAN_LIMIT = 40;
const SLICE_SCAN_LIMIT = 12;
const UNION_SCAN_LIMIT = 30;
const TYPE_SCAN_LIMIT = 12;

function isTrivialNumber(value: string): boolean {
  if (TRIVIAL_NUMBERS.has(value) || /^0[xXbBoO]/.test(value)) return true;
  const n = Number(value);
  return Number.isInteger(n) && Math.abs(n) <= SMALL_INTEGER_MAX;
}

function isSliceArgument(tokens: readonly Token[], i: number): boolean {
  const prev = tokens[i - 1]?.value;
  if (prev !== "(" && prev !== ",") return false;
  for (let j = i - 1; j >= 0 && j > i - SLICE_SCAN_LIMIT; j -= 1) {
    if (tokens[j]?.value !== "(") continue;
    return SLICE_LIKE.has(tokens[j - 1]?.value ?? "") && tokens[j - 2]?.value === ".";
  }
  return false;
}

function isIndexContext(tokens: readonly Token[], i: number): boolean {
  const prev = tokens[i - 1]?.value;
  if (prev === "[" || prev === ".") return true;
  return prev === "-" && tokens[i - 2]?.value === "[";
}

function inConstDeclaration(tokens: readonly Token[], i: number): boolean {
  for (let j = i - 1; j >= 0 && j > i - CONST_SCAN_LIMIT; j -= 1) {
    const v = tokens[j]?.value;
    if (v === ";" || v === "}") return false;
    if (v === "const" && tokens[j]?.kind === "ident") return true;
  }
  return false;
}

function isTypeAliasEquals(t: readonly Token[], eqIdx: number): boolean {
  for (let k = eqIdx - 1; k >= 0 && k > eqIdx - TYPE_SCAN_LIMIT; k -= 1) {
    const v = t[k]?.value ?? "";
    if (v === "type" && t[k]?.kind === "ident") return true;
    if (UNION_STOP.has(v)) return false;
  }
  return false;
}

function hasAdjacentPipe(t: readonly Token[], i: number): boolean {
  return t[i - 1]?.value === "|" || t[i + 1]?.value === "|";
}

function unionBoundaryResult(t: readonly Token[], j: number): boolean | null {
  const v = t[j]?.value ?? "";
  if (v === ":") return true;
  if (v === "=") return isTypeAliasEquals(t, j);
  return UNION_STOP.has(v) ? false : null;
}

function isNumericLiteralUnion(t: readonly Token[], i: number): boolean {
  if (!hasAdjacentPipe(t, i)) return false;
  for (let j = i - 1; j >= 0 && j > i - UNION_SCAN_LIMIT; j -= 1) {
    const verdict = unionBoundaryResult(t, j);
    if (verdict !== null) return verdict;
  }
  return false;
}

function isUnexplainedMagic(t: readonly Token[], i: number): boolean {
  const value = (t[i]?.value ?? "").replace(/_/g, "").replace(/n$/, "");
  if (isTrivialNumber(value) || NAMED_VALUE_PREFIXES.has(t[i - 1]?.value ?? "")) return false;
  return !(isIndexContext(t, i) || isSliceArgument(t, i) || inConstDeclaration(t, i) || isNumericLiteralUnion(t, i));
}

/** Collect unexplained magic-number findings for one source unit. */
export function magicNumberHits(unit: SourceUnit): QualityHit[] {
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
