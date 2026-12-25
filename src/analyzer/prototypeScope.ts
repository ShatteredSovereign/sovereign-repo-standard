/**
 * Enclosing function-scope detection for the prototype-pollution scanner (FM-014).
 *
 * @packageDocumentation
 */

import { matchBackward } from "./tokenWalk.js";
import type { Token } from "./tokenizer.js";

const FUNCTION_BOUNDARY_WORDS = new Set(["function"]);
const CONTROL_KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "with"]);

/** A key identifier that carries attacker-controlled object keys within a token span. */
export interface KeySource {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

/** Token span of the function (or module) enclosing a write. */
export interface Scope {
  readonly start: number;
  readonly end: number;
  readonly name: string | null;
}

/** Per-token enclosing function scopes, computed once per file in linear time. */
export interface ScopeIndex {
  at(idx: number): Scope;
}

/** enclosingScope (FM-010 / FM-014 scanner helper). */
export function buildScopeIndex(tokens: readonly Token[]): ScopeIndex {
  const closeOf = matchBracePairs(tokens);
  const moduleScope: Scope = { start: 0, end: tokens.length, name: null };
  const stack: Scope[] = [];
  const scopes: Scope[] = new Array<Scope>(tokens.length).fill(moduleScope);
  for (let i = 0; i < tokens.length; i += 1) {
    updateScopeStack({ tokens, stack, closeOf, moduleScope }, i);
    scopes[i] = topScope(stack, moduleScope);
  }
  return { at: (idx) => scopes[idx] ?? moduleScope };
}

function topScope(stack: readonly Scope[], moduleScope: Scope): Scope {
  return stack[stack.length - 1] ?? moduleScope;
}

interface ScopeWalk {
  readonly tokens: readonly Token[];
  readonly stack: Scope[];
  readonly closeOf: readonly number[];
  readonly moduleScope: Scope;
}

function updateScopeStack(walk: ScopeWalk, i: number): void {
  const v = walk.tokens[i]?.value;
  if (v === "}") walk.stack.pop();
  if (v !== "{") return;
  const close = walk.closeOf[i] ?? walk.tokens.length;
  walk.stack.push(scopeOpenedAt(walk.tokens, i, close, topScope(walk.stack, walk.moduleScope)));
}

function scopeOpenedAt(tokens: readonly Token[], i: number, close: number, outer: Scope): Scope {
  const header = functionHeaderBefore(tokens, i);
  return header === null ? outer : { start: i, end: close, name: header };
}

function matchBracePairs(tokens: readonly Token[]): number[] {
  const closeOf: number[] = new Array<number>(tokens.length).fill(-1);
  const opens: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]?.value === "{") opens.push(i);
    else if (tokens[i]?.value === "}") {
      const open = opens.pop();
      if (open !== undefined) closeOf[open] = i;
    }
  }
  return closeOf;
}

function functionHeaderBefore(tokens: readonly Token[], braceIdx: number): string | null {
  const prev = tokens[braceIdx - 1]?.value;
  if (prev === "=>") return arrowOrAssignedName(tokens, braceIdx - 1);
  if (prev !== ")") return null;
  const open = matchBackward(tokens, braceIdx - 1, "(", ")");
  if (open < 1) return null;
  return nameBeforeParamList(tokens, open);
}

function arrowOrAssignedName(tokens: readonly Token[], arrowIdx: number): string | null {
  let open = arrowIdx - 1;
  if (tokens[open]?.value === ")") open = matchBackward(tokens, open, "(", ")");
  return assignedNameBefore(tokens, open) ?? "<arrow>";
}

function nameBeforeParamList(tokens: readonly Token[], open: number): string | null {
  let i = open - 1;
  if (tokens[i]?.value === ">") {
    const lt = matchBackward(tokens, i, "<", ">");
    if (lt > 0) i = lt - 1;
  }
  const name = tokens[i];
  if (name?.kind !== "ident") return null;
  if (FUNCTION_BOUNDARY_WORDS.has(name.value)) return "<anonymous>";
  if (isControlKeyword(name.value)) return null;
  return assignedNameBefore(tokens, i) ?? name.value;
}

function isControlKeyword(value: string): boolean {
  return CONTROL_KEYWORDS.has(value) || value === "do";
}

function assignedNameBefore(tokens: readonly Token[], idx: number): string | null {
  // const name = ..., name = ..., or class field
  if (tokens[idx - 1]?.value === "=" && tokens[idx - 2]?.kind === "ident") return tokens[idx - 2]?.value ?? null;
  return null;
}

