/**
 * Enclosing-scope detection and tainted object-key tracking for the
 * prototype-pollution scanner (FM-014).
 *
 * @packageDocumentation
 */


import type { KeySource, Scope } from "./prototypeScope.js";
import { isDeclarationKeyword, readCallbackKey, readForInKey, readForOfKey } from "./prototypeLoops.js";
import { matchBackward } from "./tokenWalk.js";
import type { Token } from "./tokenizer.js";

export type { Scope };

const MERGE_NAME_RE = /merge|assign|deepset|deep_set|extend|defaults/i;

/** collectTaintedKeys (FM-010 / FM-014 scanner helper). */
/** Collect object-iteration keys once per file so repeated writes stay linear. */
export function collectIterationKeys(tokens: readonly Token[]): KeySource[] {
  const keys: KeySource[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const k = readForInKey(tokens, i) ?? readForOfKey(tokens, i) ?? readCallbackKey(tokens, i);
    if (k !== null) keys.push(k);
  }
  return keys;
}

/** collectTaintedKeys (FM-014 scanner helper). */
export function collectTaintedKeys(
  tokens: readonly Token[],
  scope: Scope,
  iterationKeys: readonly KeySource[],
): KeySource[] {
  if (!isRecursiveMergeScope(tokens, scope)) return [];
  const keys: KeySource[] = [...iterationKeys, ...parameterKeys(tokens, scope)];
  propagateLocalAliases(tokens, scope, keys);
  return keys;
}


/** True when the scope is a recursively named merge/deep-set helper. */
export function isRecursiveMergeScope(tokens: readonly Token[], scope: Scope): boolean {
  if (scope.name === null || !MERGE_NAME_RE.test(scope.name)) return false;
  return isRecursiveScope(tokens, scope);
}

function isRecursiveScope(tokens: readonly Token[], scope: Scope): boolean {
  if (scope.name === null || scope.name.startsWith("<")) return false;
  for (let i = scope.start; i < scope.end; i += 1) {
    if (tokens[i]?.value === scope.name && tokens[i + 1]?.value === "(" && tokens[i - 1]?.value !== "function") return true;
  }
  return false;
}

function propagateLocalAliases(tokens: readonly Token[], scope: Scope, keys: KeySource[]): void {
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = scope.start + 1; i < scope.end; i += 1) {
      const alias = localAliasFromTainted(tokens, i, keys) ?? destructuredAliasFromTainted(tokens, i, keys);
      if (alias !== null && !keys.some((k) => k.name === alias.name)) keys.push(alias);
    }
  }
}

function localAliasFromTainted(tokens: readonly Token[], i: number, keys: readonly KeySource[]): KeySource | null {
  if (!isDeclaredAssignment(tokens, i)) return null;
  const rhs = tokens[i + 1];
  if (rhs?.kind !== "ident" || !keys.some((k) => k.name === rhs.value)) return null;
  return { name: tokens[i - 1]?.value ?? "", start: scopeOf(keys), end: endOf(keys) };
}

function destructuredAliasFromTainted(tokens: readonly Token[], i: number, keys: readonly KeySource[]): KeySource | null {
  // const [k, ...rest] = keys;
  if (tokens[i]?.value !== "=" || tokens[i - 1]?.value !== "]") return null;
  const rhs = tokens[i + 1];
  if (rhs?.kind !== "ident" || !keys.some((k) => k.name === rhs.value)) return null;
  const open = matchBackward(tokens, i - 1, "[", "]");
  const first = tokens[open + 1];
  if (open < 0 || first?.kind !== "ident") return null;
  return { name: first.value, start: scopeOf(keys), end: endOf(keys) };
}

function isDeclaredAssignment(tokens: readonly Token[], i: number): boolean {
  if (tokens[i]?.value !== "=" || tokens[i - 1]?.kind !== "ident") return false;
  return isDeclarationKeyword(tokens[i - 2]?.value);
}

function scopeOf(keys: readonly KeySource[]): number {
  return keys[0]?.start ?? 0;
}

function endOf(keys: readonly KeySource[]): number {
  return keys[0]?.end ?? 0;
}

function parameterKeys(tokens: readonly Token[], scope: Scope): KeySource[] {
  let open = scope.start - 1;
  if (tokens[open]?.value === "=>") open -= 1;
  if (tokens[open]?.value !== ")") return [];
  const start = matchBackward(tokens, open, "(", ")");
  if (start < 0) return [];
  const out: KeySource[] = [];
  for (let i = start + 1; i < open; i += 1) {
    if (tokens[i]?.kind === "ident" && isParameterPosition(tokens, i, start)) {
      out.push({ name: tokens[i]?.value ?? "", start: scope.start, end: scope.end });
    }
  }
  return out;
}

function isParameterPosition(tokens: readonly Token[], i: number, open: number): boolean {
  const prev = tokens[i - 1]?.value;
  return i === open + 1 || prev === "," || prev === "...";
}

/** Token span of a dynamic key expression, plus the scope that contains the write. */
export interface KeyQuery {
  readonly tokens: readonly Token[];
  readonly start: number;
  readonly end: number;
  readonly scope: Scope;
}

/** keyExpressionTainted (FM-010 / FM-014 scanner helper). */
/** Sorted spans for one key name, with prefix maxima so coverage queries are logarithmic. */
interface SpanIndex {
  readonly starts: readonly number[];
  readonly prefixMaxEnd: readonly number[];
  readonly scopeStarts: ReadonlySet<number>;
}

/** Key sources indexed by identifier name for logarithmic lookup per key expression. */
export type KeyIndex = ReadonlyMap<string, SpanIndex>;

/** indexKeys (FM-014 scanner helper). */
export function indexKeys(keys: readonly KeySource[]): KeyIndex {
  const grouped = new Map<string, KeySource[]>();
  for (const k of keys) {
    const list = grouped.get(k.name);
    if (list === undefined) grouped.set(k.name, [k]);
    else list.push(k);
  }
  const index = new Map<string, SpanIndex>();
  for (const [name, list] of grouped) index.set(name, buildSpanIndex(list));
  return index;
}

function buildSpanIndex(list: readonly KeySource[]): SpanIndex {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  const starts: number[] = [];
  const prefixMaxEnd: number[] = [];
  const scopeStarts = new Set<number>();
  let maxEnd = -1;
  for (const k of sorted) {
    starts.push(k.start);
    maxEnd = Math.max(maxEnd, k.end);
    prefixMaxEnd.push(maxEnd);
    scopeStarts.add(k.start);
  }
  return { starts, prefixMaxEnd, scopeStarts };
}

/** keyExpressionTainted (FM-014 scanner helper). */
export function keyExpressionTainted(query: KeyQuery, keys: KeyIndex): boolean {
  for (let j = query.start; j < query.end; j += 1) {
    const tok = query.tokens[j];
    if (tok?.kind !== "ident") continue;
    const spans = keys.get(tok.value);
    if (spans !== undefined && spanCovers(spans, j, query.scope.start)) return true;
  }
  return false;
}

function spanCovers(spans: SpanIndex, j: number, scopeStart: number): boolean {
  if (spans.scopeStarts.has(scopeStart)) return true;
  const at = rightmostStartAtOrBefore(spans.starts, j);
  if (at < 0) return false;
  return (spans.prefixMaxEnd[at] ?? -1) >= j;
}

function rightmostStartAtOrBefore(starts: readonly number[], j: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((starts[mid] ?? 0) <= j) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}


