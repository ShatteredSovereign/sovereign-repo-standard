/**
 * Object-iteration key detection (for...in, Object.keys/entries loops and
 * callbacks) for the prototype-pollution scanner (FM-014).
 *
 * @packageDocumentation
 */

import type { KeySource } from "./prototypeScope.js";
import { matchForward } from "./tokenWalk.js";
import type { Token } from "./tokenizer.js";

const KEY_LIST_FNS = new Set(["keys", "entries", "getOwnPropertyNames"]);

/** readForInKey (FM-010 / FM-014 scanner helper). */
export function readForInKey(tokens: readonly Token[], i: number): KeySource | null {
  const close = forHeaderClose(tokens, i);
  if (close < 0) return null;
  const inIdx = findHeaderKeyword(tokens, i + 2, close);
  if (inIdx < 0 || tokens[inIdx - 1]?.kind !== "ident") return null;
  const body = loopBodySpan(tokens, close);
  return { name: tokens[inIdx - 1]?.value ?? "", start: body[0], end: body[1] };
}

function forHeaderClose(tokens: readonly Token[], i: number): number {
  if (tokens[i]?.value !== "for" || tokens[i + 1]?.value !== "(") return -1;
  return matchForward(tokens, i + 1, "(", ")");
}

/** Index of the `in` keyword in a for header, or -1 when the header is a for-of loop. */
function findHeaderKeyword(tokens: readonly Token[], start: number, end: number): number {
  for (let j = start; j < end; j += 1) {
    if (tokens[j]?.value === "of") return -1;
    if (tokens[j]?.value === "in") return j;
  }
  return -1;
}

/** readForOfKey (FM-010 / FM-014 scanner helper). */
export function readForOfKey(tokens: readonly Token[], i: number): KeySource | null {
  const close = forHeaderClose(tokens, i);
  const ofIdx = findTopLevelOf(tokens, i + 2, close);
  if (close < 0 || ofIdx < 0 || !isKeyListIterable(tokens, ofIdx + 1, close)) return null;
  const name = bindingKeyName(tokens, i + 2, ofIdx);
  if (name === null) return null;
  const body = loopBodySpan(tokens, close);
  return { name, start: body[0], end: body[1] };
}

function findTopLevelOf(tokens: readonly Token[], start: number, end: number): number {
  for (let j = start; j < end; j += 1) {
    if (tokens[j]?.value === "of") return j;
  }
  return -1;
}

function isKeyListIterable(tokens: readonly Token[], start: number, end: number): boolean {
  for (let j = start; j < end; j += 1) {
    if (isKeyListMember(tokens, j)) return true;
  }
  return false;
}

function isKeyListMember(tokens: readonly Token[], j: number): boolean {
  if (tokens[j]?.kind !== "ident" || tokens[j - 1]?.value !== ".") return false;
  const v = tokens[j]?.value ?? "";
  const owner = tokens[j - 2]?.value;
  if (owner === "Object") return KEY_LIST_FNS.has(v);
  return owner === "Reflect" && v === "ownKeys";
}

function bindingKeyName(tokens: readonly Token[], start: number, end: number): string | null {
  let j = start;
  if (isDeclarationKeyword(tokens[start]?.value)) j += 1;
  if (tokens[j]?.value === "[") {
    const inner = tokens[j + 1];
    return inner?.kind === "ident" ? inner.value : null;
  }
  return tokens[j]?.kind === "ident" && j < end ? (tokens[j]?.value ?? null) : null;
}

/** isDeclarationKeyword (FM-010 / FM-014 scanner helper). */
export function isDeclarationKeyword(value: string | undefined): boolean {
  return value === "const" || value === "let" || value === "var";
}

/** readCallbackKey (FM-010 / FM-014 scanner helper). */
export function readCallbackKey(tokens: readonly Token[], i: number): KeySource | null {
  // Object.keys(o).forEach((k) => ...) / .map / .flatMap
  if (!isObjectKeyListCall(tokens, i)) return null;
  const callClose = matchForward(tokens, i + 1, "(", ")");
  if (!isIterationCallbackCall(tokens, callClose)) return null;
  const cbOpen = callClose + 3;
  const cbClose = matchForward(tokens, cbOpen, "(", ")");
  let paramStart = tokens[cbOpen + 1]?.value === "(" ? cbOpen + 2 : cbOpen + 1;
  if (isReduceMethod(tokens[callClose + 2]?.value)) paramStart = secondParamStart(tokens, paramStart, cbClose);
  const name = paramStart < 0 ? null : bindingKeyName(tokens, paramStart, cbClose);
  if (name === null || cbClose < 0) return null;
  const body = callbackBodySpan(tokens, cbClose);
  return { name, start: body[0], end: body[1] };
}

const CALLBACK_METHODS = new Set(["forEach", "map", "flatMap", "reduce", "reduceRight"]);

function isObjectKeyListCall(tokens: readonly Token[], i: number): boolean {
  if (tokens[i]?.kind !== "ident" || !KEY_LIST_FNS.has(tokens[i]?.value ?? "")) return false;
  return tokens[i - 1]?.value === "." && tokens[i - 2]?.value === "Object";
}

function isIterationCallbackCall(tokens: readonly Token[], callClose: number): boolean {
  if (callClose < 0 || tokens[callClose + 1]?.value !== ".") return false;
  if (!CALLBACK_METHODS.has(tokens[callClose + 2]?.value ?? "")) return false;
  return tokens[callClose + 3]?.value === "(";
}

function isReduceMethod(value: string | undefined): boolean {
  return value === "reduce" || value === "reduceRight";
}

/** Index of the second callback parameter (the key in reduce callbacks), or -1. */
function secondParamStart(tokens: readonly Token[], first: number, end: number): number {
  for (let j = first; j < end; j += 1) {
    if (tokens[j]?.value === ",") return j + 1;
  }
  return -1;
}

function callbackBodySpan(tokens: readonly Token[], cbClose: number): [number, number] {
  let arrow = cbClose;
  while (arrow > 0 && tokens[arrow]?.value !== "=>") arrow -= 1;
  let j = tokens[arrow]?.value === "=>" ? arrow + 1 : cbClose + 1;
  if (tokens[j]?.value === "=>") j += 1;
  if (tokens[j]?.value !== "{") return [j, tokens.length];
  const end = matchForward(tokens, j, "{", "}");
  return [j, end < 0 ? tokens.length : end];
}

function loopBodySpan(tokens: readonly Token[], closeParen: number): [number, number] {
  if (tokens[closeParen + 1]?.value === "{") {
    const end = matchForward(tokens, closeParen + 1, "{", "}");
    return [closeParen + 1, end < 0 ? tokens.length : end];
  }
  let j = closeParen + 1;
  while (j < tokens.length && tokens[j]?.value !== ";") j += 1;
  return [closeParen + 1, j];
}
