/**
 * Deterministic token-level scanner for prototype pollution sinks (FM-014).
 *
 * Flags direct `Object.prototype` / `__proto__` mutation and unguarded dynamic
 * property writes (`target[key] = ...`) whose key is an object-iteration key
 * (`for...in`, `Object.keys`, `Object.entries`, `Object.getOwnPropertyNames`,
 * `Reflect.ownKeys`) or a recursive-merge key.
 *
 * @packageDocumentation
 */

import type { FailureModeHit } from "./failOpenScan.js";
import type { ScopeIndex } from "./prototypeScope.js";
import { inspectDirectPrototypeMutation } from "./prototypeDirect.js";
import { buildGuardIndex, isGuarded } from "./prototypeGuards.js";
import { buildScopeIndex } from "./prototypeScope.js";
import type { GuardIndex } from "./prototypeGuards.js";
import { collectIterationKeys, collectTaintedKeys, indexKeys, isRecursiveMergeScope, keyExpressionTainted } from "./prototypeKeys.js";
import type { Scope } from "./prototypeKeys.js";
import { hasJustificationComment, matchForward, splitArguments } from "./tokenWalk.js";
import type { CommentSpan, Token } from "./tokenizer.js";

const OPT_OUT_RE = /\bprototype-pollution-ok:\s*\S/i;
const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "||=", "&&=", "??="]);

interface ScanUnit {
  readonly source: string;
  readonly tokens: readonly Token[];
  readonly comments: readonly CommentSpan[];
  readonly iterationKeys: ReturnType<typeof collectIterationKeys>;
  readonly iterationIndex: ReturnType<typeof indexKeys>;
  readonly scopes: ScopeIndex;
  readonly scopeKeys: Map<number, ReturnType<typeof indexKeys>>;
  readonly guardIndex: GuardIndex;
}

/** Find prototype-pollution sinks in one tokenized source file (FM-014). */
export function findPrototypePollutionSinks(
  source: string,
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
): FailureModeHit[] {
  const unit: ScanUnit = { source, tokens, comments, iterationKeys: collectIterationKeys(tokens),
    iterationIndex: indexKeys(collectIterationKeys(tokens)), scopes: buildScopeIndex(tokens), scopeKeys: new Map(), guardIndex: buildGuardIndex(tokens) };
  const hits: FailureModeHit[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const hit = inspectTokenAt(unit, i);
    if (hit !== null && !hasJustificationComment(unit.source, unit.comments, hit.line, OPT_OUT_RE)) hits.push(hit);
  }
  return hits;
}

function keysForScope(
  unit: ScanUnit,
  tokens: readonly Token[],
  scope: Scope,
): ReturnType<typeof indexKeys> {
  const cached = unit.scopeKeys.get(scope.start);
  if (cached !== undefined) return cached;
  const extra = collectTaintedKeys(tokens, scope, unit.iterationKeys);
  const result = extra.length === 0 ? unit.iterationIndex : indexKeys(extra);
  unit.scopeKeys.set(scope.start, result);
  return result;
}

function inspectTokenAt(unit: ScanUnit, i: number): FailureModeHit | null {
  const direct = inspectDirectPrototypeMutation(unit.tokens, i);
  if (direct !== null) return direct;
  const assigned = inspectObjectAssign(unit, i);
  if (assigned !== null) return assigned;
  return inspectDynamicWrite(unit, i);
}

/** `Object.assign(target, source)` copies keys with [[Set]], so `__proto__` can pollute. */
function inspectObjectAssign(unit: ScanUnit, i: number): FailureModeHit | null {
  const tokens = unit.tokens;
  if (!isObjectAssignCall(tokens, i)) return null;
  const close = matchForward(tokens, i + 3, "(", ")");
  if (close < 0) return null;
  const args = splitArguments(tokens, i + 4, close);
  if (!assignSourceIsDynamic(tokens, args[1])) return null;
  if (!assignInTaintedContext(unit, i)) return null;
  const scope = unit.scopes.at(i);
  if (isGuarded(unit.guardIndex, scope, assignTargetName(tokens, args[0]), i)) return null;
  return { line: tokens[i]?.line ?? 1, detail: "unguarded Object.assign in object iteration or recursive merge (FM-014)" };
}

function assignTargetName(tokens: readonly Token[], target: readonly [number, number] | undefined): string {
  const tok = tokens[target?.[0] ?? -1];
  return tok?.kind === "ident" ? tok.value : "<expr>";
}

function isObjectAssignCall(tokens: readonly Token[], i: number): boolean {
  return tokens[i]?.value === "Object" && tokens[i + 1]?.value === "." && tokens[i + 2]?.value === "assign" && tokens[i + 3]?.value === "(";
}

function assignSourceIsDynamic(tokens: readonly Token[], source: readonly [number, number] | undefined): boolean {
  if (source === undefined) return false;
  if (tokens[source[0]]?.value !== "{") return true;
  const close = matchForward(tokens, source[0], "{", "}");
  if (close < 0) return true;
  for (let j = source[0] + 1; j < close; j += 1) {
    if (tokens[j]?.value === "[" || tokens[j]?.value === "...") return true;
  }
  return false;
}

function assignInTaintedContext(unit: ScanUnit, i: number): boolean {
  if (isRecursiveMergeScope(unit.tokens, unit.scopes.at(i))) return true;
  return unit.iterationKeys.some((k) => i >= k.start && i <= k.end);
}

function inspectDynamicWrite(unit: ScanUnit, i: number): FailureModeHit | null {
  const tokens = unit.tokens;
  const write = readDynamicWrite(tokens, i) ?? readIndirectKeyWrite(tokens, i) ?? readDefineCallWrite(tokens, i);
  if (write === null) return null;
  if (isNumericIndex(tokens, write.keyStart, write.keyEnd)) return null;
  const scope = unit.scopes.at(i);
  const tainted = keyExpressionTainted(
    { tokens, start: write.keyStart, end: write.keyEnd, scope },
    keysForScope(unit, tokens, scope),
  );
  if (!tainted) return null;
  if (isGuarded(unit.guardIndex, scope, write.target, i)) return null;
  return {
    line: tokens[i]?.line ?? 1,
    detail: `unguarded dynamic property write ${write.target}[...] in object iteration or recursive merge (FM-014)`,
  };
}

/**
 * Indirect dynamic writes anchored at the `[` of the key:
 * `{ [key]: value }` computed literal properties (Object.assign / object spread sources),
 * and `{ [key]: target.x } = src` destructuring assignment.
 */
function readIndirectKeyWrite(tokens: readonly Token[], i: number): DynamicWrite | null {
  if (tokens[i]?.value !== "[" || tokens[i - 1]?.value !== "{") return null;
  const close = matchForward(tokens, i, "[", "]");
  if (close < i + 2 || tokens[close + 1]?.value !== ":") return null;
  return { target: "<computed>", keyStart: i + 1, keyEnd: close };
}

/**
 * Indirect dynamic writes anchored at the callee: `Object.defineProperty(t, key, ...)`,
 * `Object.defineProperties`, and `Reflect.set(t, key, value)`.
 */
function readDefineCallWrite(tokens: readonly Token[], i: number): DynamicWrite | null {
  const kind = defineCallKind(tokens, i);
  if (kind === null || tokens[i + 3]?.value !== "(") return null;
  const close = matchForward(tokens, i + 3, "(", ")");
  if (close < 0) return null;
  const args = splitArguments(tokens, i + 4, close);
  const keyArg = args[1];
  if (keyArg === undefined) return null;
  const targetTok = tokens[i + 4];
  return { target: targetTok?.kind === "ident" ? targetTok.value : "<expr>", keyStart: keyArg[0], keyEnd: keyArg[1] };
}

function defineCallKind(tokens: readonly Token[], i: number): string | null {
  if (tokens[i + 1]?.value !== ".") return null;
  const owner = tokens[i]?.value;
  const fn = tokens[i + 2]?.value ?? "";
  if (owner === "Reflect" && fn === "set") return fn;
  if (owner === "Object" && (fn === "defineProperty" || fn === "defineProperties")) return fn;
  return null;
}

const COMPOUND_PREFIXES = new Set(["+", "-", "*", "/", "%", "??", "||", "&&", "**"]);

function isAssignmentAt(tokens: readonly Token[], i: number): boolean {
  const v = tokens[i]?.value ?? "";
  if (ASSIGN_OPS.has(v)) return true;
  return COMPOUND_PREFIXES.has(v) && tokens[i + 1]?.value === "=";
}

interface DynamicWrite {
  readonly target: string;
  readonly keyStart: number;
  readonly keyEnd: number;
}

function readDynamicWrite(tokens: readonly Token[], i: number): DynamicWrite | null {
  if (tokens[i]?.value !== "[") return null;
  const prev = tokens[i - 1];
  if (!isWriteTarget(prev)) return null;
  const close = matchForward(tokens, i, "[", "]");
  if (close < i + 2) return null;
  if (!isAssignmentAt(tokens, close + 1)) return null;
  const target = prev?.kind === "ident" ? prev.value : "<expr>";
  return { target, keyStart: i + 1, keyEnd: close };
}

const NON_TARGET_KEYWORDS = new Set(["return", "typeof", "await", "yield", "in", "of", "case"]);

function isWriteTarget(prev: Token | undefined): boolean {
  if (prev === undefined) return false;
  if (prev.value === "]" || prev.value === ")") return true;
  return prev.kind === "ident" && !NON_TARGET_KEYWORDS.has(prev.value);
}

function isNumericIndex(tokens: readonly Token[], start: number, end: number): boolean {
  if (end - start === 1 && tokens[start]?.kind === "number") return true;
  return false;
}

