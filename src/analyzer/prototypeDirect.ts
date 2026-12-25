/**
 * Direct Object.prototype / __proto__ mutation detection (FM-014).
 *
 * @packageDocumentation
 */

import type { FailureModeHit } from "./failOpenScan.js";
import { matchForward } from "./tokenWalk.js";
import type { Token } from "./tokenizer.js";

const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "||=", "&&=", "??="]);

/** inspectDirectPrototypeMutation (FM-010 / FM-014 scanner helper). */
export function inspectDirectPrototypeMutation(tokens: readonly Token[], i: number): FailureModeHit | null {
  const line = tokens[i]?.line ?? 1;
  if (isObjectPrototypeTarget(tokens, i) && isMutationAfter(tokens, prototypeTargetEnd(tokens, i))) {
    return { line, detail: "direct mutation of Object.prototype (FM-014)" };
  }
  if (isProtoMemberWrite(tokens, i)) return { line, detail: "direct mutation through __proto__ (FM-014)" };
  if (isComputedPrototypeMutation(tokens, i)) {
    return { line, detail: "direct mutation of Object.prototype (FM-014)" };
  }
  if (isDefinePropertyOnPrototype(tokens, i)) {
    return { line, detail: "Object.defineProperty/setPrototypeOf on Object.prototype (FM-014)" };
  }
  return null;
}

function isObjectPrototypeTarget(tokens: readonly Token[], i: number): boolean {
  return (
    tokens[i]?.value === "Object" &&
    tokens[i + 1]?.value === "." &&
    tokens[i + 2]?.value === "prototype" &&
    tokens[i - 1]?.value !== "."
  );
}

function prototypeTargetEnd(tokens: readonly Token[], i: number): number {
  const next = tokens[i + 3]?.value;
  if (next === ".") return i + 5;
  if (next === "[") {
    const close = matchForward(tokens, i + 3, "[", "]");
    return close < 0 ? i + 4 : close + 1;
  }
  return i + 3;
}

function isMutationAfter(tokens: readonly Token[], idx: number): boolean {
  return ASSIGN_OPS.has(tokens[idx]?.value ?? "");
}

function isProtoMemberWrite(tokens: readonly Token[], i: number): boolean {
  const after = protoAccessEnd(tokens, i);
  if (after < 0) return false;
  if (isMutationAfter(tokens, after)) return true;
  return tokens[after]?.value === "." || tokens[after]?.value === "[";
}

/** Index just past a `__proto__` member or computed access at i, or -1. */
function protoAccessEnd(tokens: readonly Token[], i: number): number {
  const tok = tokens[i];
  if (tok?.kind === "ident" && tok.value === "__proto__" && tokens[i - 1]?.value === ".") return i + 1;
  if (tok?.kind === "string" && tok.value.slice(1, -1) === "__proto__" && tokens[i - 1]?.value === "[") return i + 2;
  return -1;
}

function isComputedPrototypeMutation(tokens: readonly Token[], i: number): boolean {
  // Object["prototype"].x = ... or Object["prototype"][k] = ...
  if (tokens[i]?.value !== "Object" || tokens[i + 1]?.value !== "[") return false;
  const key = tokens[i + 2];
  if (key?.kind !== "string" || key.value.slice(1, -1) !== "prototype" || tokens[i + 3]?.value !== "]") return false;
  return isMutationAfter(tokens, computedPrototypeEnd(tokens, i));
}

function computedPrototypeEnd(tokens: readonly Token[], i: number): number {
  const next = tokens[i + 4]?.value;
  if (next === ".") return i + 6;
  if (next !== "[") return i + 4;
  const close = matchForward(tokens, i + 4, "[", "]");
  return close < 0 ? i + 5 : close + 1;
}

function isDefinePropertyOnPrototype(tokens: readonly Token[], i: number): boolean {
  if (tokens[i]?.value !== "Object" || tokens[i + 1]?.value !== ".") return false;
  const fn = tokens[i + 2]?.value ?? "";
  if (fn !== "defineProperty" && fn !== "defineProperties" && fn !== "setPrototypeOf") return false;
  if (tokens[i + 3]?.value !== "(") return false;
  return isObjectPrototypeTarget(tokens, i + 4);
}

