/**
 * Prototype-pollution guard detection (FM-014).
 *
 * A dynamic write is guarded when the enclosing function, before the write,
 * mentions `__proto__`, `constructor`, or `prototype`, assigns the target from
 * `Object.create(null)`, or checks the key against a literal Set/Map/array allowlist.
 * Guards inside a nested function do not count.
 *
 * @packageDocumentation
 */

import { buildScopeIndex } from "./prototypeScope.js";
import type { Scope, ScopeIndex } from "./prototypeScope.js";
import { matchForward } from "./tokenWalk.js";
import type { Token } from "./tokenizer.js";

const MAX_TYPE_ANNOTATION_TOKENS = 40;
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Precomputed guard positions for one source file. */
export interface GuardIndex {
  readonly dangerous: readonly number[];
  readonly nullPrototype: ReadonlyMap<string, readonly number[]>;
  readonly allowlistChecks: readonly number[];
  readonly scopes: ScopeIndex;
}

/** Precompute guard positions once so each write checks its prefix in logarithmic time. */
export function buildGuardIndex(tokens: readonly Token[]): GuardIndex {
  const dangerous: number[] = [];
  const nullPrototype = new Map<string, number[]>();
  const scopes = buildScopeIndex(tokens);
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok?.kind === "string" && DANGEROUS_KEYS.has(tok.value.slice(1, -1))) dangerous.push(i);
    recordNullPrototype(tokens, i, nullPrototype);
  }
  return { dangerous, nullPrototype, allowlistChecks: collectAllowlistChecks(tokens), scopes };
}

/** Names bound to `new Set([...])`, `new Map([...])`, or an array literal of string keys. */
function collectLiteralAllowlists(tokens: readonly Token[]): Map<string, number[]> {
  const names = new Map<string, number[]>();
  for (let i = 1; i < tokens.length; i += 1) recordAllowlistBinding(tokens, i, names);
  return names;
}

function recordAllowlistBinding(tokens: readonly Token[], i: number, names: Map<string, number[]>): void {
  if (tokens[i]?.value !== "=" || tokens[i - 1]?.kind !== "ident") return;
  if (!isLiteralAllowlistInit(tokens, i + 1)) return;
  const name = tokens[i - 1]?.value ?? "";
  const list = names.get(name);
  if (list === undefined) names.set(name, [i]);
  else list.push(i);
}

function isLiteralAllowlistInit(tokens: readonly Token[], i: number): boolean {
  if (tokens[i]?.value === "[") return literalArray(tokens, i);
  if (tokens[i]?.value !== "new") return false;
  const kind = tokens[i + 1]?.value;
  if (kind !== "Set" && kind !== "Map") return false;
  if (tokens[i + 2]?.value !== "(" || tokens[i + 3]?.value !== "[") return false;
  return literalArray(tokens, i + 3);
}

function literalArray(tokens: readonly Token[], open: number): boolean {
  const close = matchForward(tokens, open, "[", "]");
  if (close < 0) return false;
  for (let i = open + 1; i < close; i += 1) {
    const tok = tokens[i];
    if (tok?.value === ",") continue;
    if (tok?.kind !== "string") return false;
  }
  return close > open + 1;
}

function recordNullPrototype(tokens: readonly Token[], i: number, into: Map<string, number[]>): void {
  const tok = tokens[i];
  if (tok?.kind !== "ident") return;
  if (!isNullPrototypeTarget(tokens, i, tok.value)) return;
  const list = into.get(tok.value);
  if (list === undefined) into.set(tok.value, [i]);
  else list.push(i);
}

/** True when a preceding same-function guard protects the write at writeIdx. */
export function isGuarded(guardIndex: GuardIndex, scope: Scope, target: string, writeIdx: number): boolean {
  const limit = Math.min(scope.end, writeIdx);
  if (hasSameScopePosition(guardIndex, guardIndex.dangerous, scope, limit)) return true;
  if (hasPositionInRange(guardIndex.nullPrototype.get(target) ?? [], scope.start, limit)) return true;
  return hasAllowlistCheck(guardIndex, scope, limit);
}

function hasSameScopePosition(guardIndex: GuardIndex, positions: readonly number[], scope: Scope, limit: number): boolean {
  for (const pos of positionsInRange(positions, scope.start, limit)) {
    if (guardIndex.scopes.at(pos).start === scope.start) return true;
  }
  return false;
}

function collectAllowlistChecks(tokens: readonly Token[]): number[] {
  const allowlists = collectLiteralAllowlists(tokens);
  const checks: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isAllowlistMembershipCall(tokens, i)) continue;
    const decls = allowlists.get(tokens[i]?.value ?? "") ?? [];
    if (decls.some((d) => d < i)) checks.push(i);
  }
  return checks;
}

function hasAllowlistCheck(guardIndex: GuardIndex, scope: Scope, limit: number): boolean {
  return hasSameScopePosition(guardIndex, guardIndex.allowlistChecks, scope, limit);
}

function isAllowlistMembershipCall(tokens: readonly Token[], i: number): boolean {
  if (tokens[i]?.kind !== "ident" || tokens[i + 1]?.value !== ".") return false;
  const method = tokens[i + 2]?.value;
  if (method !== "has" && method !== "includes") return false;
  return tokens[i + 3]?.value === "(";
}

function positionsInRange(positions: readonly number[], start: number, limit: number): number[] {
  const out: number[] = [];
  let i = leftmostAtOrAfter(positions, start);
  while (i < positions.length && (positions[i] ?? limit) < limit) {
    out.push(positions[i] ?? 0);
    i += 1;
  }
  return out;
}

function leftmostAtOrAfter(positions: readonly number[], start: number): number {
  let lo = 0;
  let hi = positions.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((positions[mid] ?? 0) < start) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** True when a sorted position list contains an index in [start, limit). */
function hasPositionInRange(positions: readonly number[], start: number, limit: number): boolean {
  let lo = 0;
  let hi = positions.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((positions[mid] ?? 0) >= start) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  if (ans < 0) return false;
  return (positions[ans] ?? limit) < limit;
}

function isNullPrototypeTarget(tokens: readonly Token[], i: number, target: string): boolean {
  // const target = Object.create(null) or target = Object.create(null)
  if (tokens[i]?.kind !== "ident" || tokens[i]?.value !== target) return false;
  const eq = assignmentIndexAfter(tokens, i + 1);
  if (eq < 0) return false;
  return isObjectCreateNull(tokens, eq + 1);
}

/** Find `=` after an optional `: Type` annotation, stopping at statement boundaries. */
function assignmentIndexAfter(tokens: readonly Token[], start: number): number {
  for (let j = start; j < Math.min(tokens.length, start + MAX_TYPE_ANNOTATION_TOKENS); j += 1) {
    const v = tokens[j]?.value;
    if (v === "=") return j;
    if (v === ";" || v === "{" || v === "}" || v === ")") return -1;
  }
  return -1;
}

function isObjectCreateNull(tokens: readonly Token[], i: number): boolean {
  return (
    tokens[i]?.value === "Object" &&
    tokens[i + 1]?.value === "." &&
    tokens[i + 2]?.value === "create" &&
    tokens[i + 3]?.value === "(" &&
    tokens[i + 4]?.value === "null"
  );
}



