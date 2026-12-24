/**
 * Pure pass-through wrapper detector over the TypeScript/JavaScript token stream.
 *
 * Flags functions whose entire body forwards parameters directly to another call
 * without adding validation, transformation, defaults, or error handling.
 *
 * @packageDocumentation
 */

import type { Token } from "./tokenizer.js";

/** Detected pure pass-through wrapper function. */
export interface PassthroughWrapper {
  readonly file: string;
  readonly name: string;
  readonly line: number;
  readonly target: string;
}

const FORBIDDEN_CALLEES = new Set(["new", "typeof", "void", "delete", "throw", "yield"]);
const OPEN_GROUP = new Set(["(", "[", "{", "<"]);
const CLOSE_GROUP = new Set([")", "]", "}", ">"]);
const BODY_STOP = new Set([";", "=>"]);
const TYPE_OPEN = new Set(["<", "("]);
const TYPE_CLOSE = new Set([">", ")"]);

/** Find all pure pass-through wrapper functions in a tokenized source file. */
export function findPassthroughWrappers(
  file: string,
  tokens: readonly Token[],
): PassthroughWrapper[] {
  const out: PassthroughWrapper[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i], "function")) continue;
    const wrapper = checkFunctionPassthrough(file, tokens, i);
    if (wrapper !== null) out.push(wrapper);
  }
  return out;
}

function checkFunctionPassthrough(
  file: string,
  tokens: readonly Token[],
  fnIdx: number,
): PassthroughWrapper | null {
  const header = parseFunctionHeader(tokens, fnIdx);
  if (header === null) return null;
  const params = extractSimpleParamNames(tokens, header.paramOpen + 1, header.paramClose - 1);
  if (params === null) return null;
  const bodyStart = findFunctionBodyBrace(tokens, header.paramClose + 1);
  if (bodyStart < 0) return null;
  const bodyEnd = skipBalanced(tokens, bodyStart, "{", "}");
  if (bodyEnd < 0) return null;
  const target = matchSingleForwardingCall(tokens, bodyStart + 1, bodyEnd - 1, params);
  if (target === null) return null;
  return { file, name: header.name, line: tokens[fnIdx]?.line ?? 1, target };
}

function parseFunctionHeader(
  tokens: readonly Token[],
  fnIdx: number,
): { readonly name: string; readonly paramOpen: number; readonly paramClose: number } | null {
  let cursor = fnIdx + 1;
  if (isPunct(tokens[cursor], "*")) cursor += 1;
  const nameTok = tokens[cursor];
  if (nameTok?.kind !== "ident") return null;
  cursor = skipOptionalTypeParams(tokens, cursor + 1);
  if (!isPunct(tokens[cursor], "(")) return null;
  const paramClose = skipBalanced(tokens, cursor, "(", ")");
  if (paramClose < 0) return null;
  return { name: nameTok.value, paramOpen: cursor, paramClose };
}

function skipOptionalTypeParams(tokens: readonly Token[], idx: number): number {
  if (!isPunct(tokens[idx], "<")) return idx;
  const close = skipBalanced(tokens, idx, "<", ">");
  return close < 0 ? idx : close + 1;
}

function extractSimpleParamNames(
  tokens: readonly Token[],
  start: number,
  end: number,
): Set<string> | null {
  if (start > end) return new Set();
  const names = new Set<string>();
  let state = { depth: 0, expectingName: true };
  for (let i = start; i <= end; i += 1) {
    const tok = tokens[i];
    if (tok === undefined) break;
    const next = advanceParamState(tok, state.depth, state.expectingName, names);
    if (next === null) return null;
    state = next;
  }
  return names;
}

function advanceParamState(
  tok: Token,
  depth: number,
  expectingName: boolean,
  names: Set<string>,
): { readonly depth: number; readonly expectingName: boolean } | null {
  if (tok.kind === "punct") return handleParamPunct(tok.value, depth, expectingName);
  if (depth === 0 && expectingName && tok.kind === "ident") {
    names.add(tok.value);
    return { depth: 0, expectingName: false };
  }
  return { depth, expectingName };
}

function handleParamPunct(
  val: string,
  depth: number,
  expectingName: boolean,
): { readonly depth: number; readonly expectingName: boolean } | null {
  if (depth === 0 && val === ",") return { depth: 0, expectingName: true };
  if (depth === 0 && val === "=") return null;
  if (OPEN_GROUP.has(val)) {
    const isDestructure = expectingName && (val === "{" || val === "[");
    return isDestructure ? null : { depth: depth + 1, expectingName };
  }
  if (CLOSE_GROUP.has(val)) return { depth: Math.max(0, depth - 1), expectingName };
  return { depth, expectingName };
}

function matchSingleForwardingCall(
  tokens: readonly Token[],
  start: number,
  end: number,
  paramNames: ReadonlySet<string>,
): string | null {
  const trimmed = trimCallBounds(tokens, start, end);
  if (trimmed === null) return null;
  const callee = readCalleeChain(tokens, trimmed.cursor, trimmed.stop);
  if (callee === null || FORBIDDEN_CALLEES.has(callee.name)) return null;
  if (!isPunct(tokens[callee.nextIdx], "(")) return null;
  const closeIdx = skipBalanced(tokens, callee.nextIdx, "(", ")");
  if (closeIdx !== trimmed.stop) return null;
  const pure = areArgsPureParams(tokens, callee.nextIdx + 1, closeIdx - 1, paramNames);
  return pure ? callee.name : null;
}

function trimCallBounds(
  tokens: readonly Token[],
  start: number,
  end: number,
): { readonly cursor: number; readonly stop: number } | null {
  let cursor = start;
  let stop = end;
  while (stop >= cursor && isPunct(tokens[stop], ";")) stop -= 1;
  if (cursor > stop) return null;
  if (isIdent(tokens[cursor], "return")) cursor += 1;
  if (isIdent(tokens[cursor], "await")) cursor += 1;
  return cursor <= stop ? { cursor, stop } : null;
}

function readCalleeChain(
  tokens: readonly Token[],
  start: number,
  stop: number,
): { readonly name: string; readonly nextIdx: number } | null {
  const first = tokens[start];
  if (first?.kind !== "ident") return null;
  let name = first.value;
  let idx = start + 1;
  while (idx + 1 <= stop && isPunct(tokens[idx], ".") && tokens[idx + 1]?.kind === "ident") {
    name += "." + (tokens[idx + 1]?.value ?? "");
    idx += 2;
  }
  return { name, nextIdx: idx };
}

function areArgsPureParams(
  tokens: readonly Token[],
  start: number,
  end: number,
  paramNames: ReadonlySet<string>,
): boolean {
  if (start > end) return paramNames.size === 0;
  let i = start;
  while (i <= end) {
    const nextIdx = consumeOneParamArg(tokens, i, end, paramNames);
    if (nextIdx < 0) return false;
    i = nextIdx;
  }
  return true;
}

function consumeOneParamArg(
  tokens: readonly Token[],
  idx: number,
  end: number,
  paramNames: ReadonlySet<string>,
): number {
  let i = isPunct(tokens[idx], "...") ? idx + 1 : idx;
  const arg = tokens[i];
  if (arg?.kind !== "ident" || !paramNames.has(arg.value)) return -1;
  i += 1;
  if (i > end) return i;
  return isPunct(tokens[i], ",") ? i + 1 : -1;
}

function findFunctionBodyBrace(tokens: readonly Token[], start: number): number {
  let depth = 0;
  for (let i = start; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok?.kind !== "punct") continue;
    const action = classifyBodyBraceToken(tok.value, depth);
    if (action === "open") return i;
    if (action === "stop") return -1;
    depth = action;
  }
  return -1;
}

function classifyBodyBraceToken(val: string, depth: number): "open" | "stop" | number {
  if (depth === 0) {
    if (val === "{") return "open";
    if (BODY_STOP.has(val)) return "stop";
  }
  if (TYPE_OPEN.has(val)) return depth + 1;
  if (TYPE_CLOSE.has(val)) return Math.max(0, depth - 1);
  return depth;
}

/** Find matching closing delimiter index starting from an opening delimiter. */
export function skipBalanced(
  tokens: readonly Token[],
  start: number,
  open: string,
  close: string,
): number {
  let depth = 0;
  for (let i = start; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok?.kind !== "punct") continue;
    if (tok.value === open) depth += 1;
    else if (tok.value === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isIdent(tok: Token | undefined, val: string): boolean {
  return tok?.kind === "ident" && tok.value === val;
}

function isPunct(tok: Token | undefined, val: string): boolean {
  return tok?.kind === "punct" && tok.value === val;
}
