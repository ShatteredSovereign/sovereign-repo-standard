/**
 * Token-level safety scanners: swallowed catch blocks, explicit any, and process.exit calls.
 *
 * @packageDocumentation
 */

import type { CommentSpan, Token } from "./tokenizer.js";

/** Return 1-based lines of empty catch blocks lacking an intent comment. */
export function findSwallowedCatches(
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
): number[] {
  const lines: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok?.kind !== "ident" || tok.value !== "catch") continue;
    if (isSwallowedCatchAt(tokens, comments, i)) lines.push(tok.line);
  }
  return lines;
}

/** Return 1-based lines of explicit `: any`, `as any`, or `<any>` usages. */
export function findExplicitAny(tokens: readonly Token[]): number[] {
  const lines: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok?.kind === "ident" && tok.value === "any" && isExplicitAnyContext(tokens, i)) {
      lines.push(tok.line);
    }
  }
  return lines;
}

/** Return 1-based lines of `process.exit(` calls. */
export function findProcessExitCalls(tokens: readonly Token[]): number[] {
  const lines: number[] = [];
  for (let i = 0; i + 3 < tokens.length; i += 1) {
    const t0 = tokens[i];
    if (t0?.kind === "ident" && t0.value === "process" && isExitCallTail(tokens, i)) {
      lines.push(t0.line);
    }
  }
  return lines;
}

function isSwallowedCatchAt(
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
  catchIdx: number,
): boolean {
  const openBrace = findCatchOpenBrace(tokens, catchIdx + 1);
  if (openBrace < 0) return false;
  const closeBrace = tokens[openBrace + 1];
  if (!isPunct(closeBrace, "}")) return false;
  const start = tokens[openBrace]?.end ?? 0;
  const end = closeBrace?.start ?? 0;
  return !comments.some((c) => c.start >= start && c.end <= end);
}

function findCatchOpenBrace(tokens: readonly Token[], idx: number): number {
  if (isPunct(tokens[idx], "{")) return idx;
  if (!isPunct(tokens[idx], "(")) return -1;
  const close = findCloseParen(tokens, idx);
  return close >= 0 && isPunct(tokens[close + 1], "{") ? close + 1 : -1;
}

function findCloseParen(tokens: readonly Token[], openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const v = tokens[i]?.value;
    if (v === "(") depth += 1;
    else if (v === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isExplicitAnyContext(tokens: readonly Token[], idx: number): boolean {
  const prev = tokens[idx - 1];
  const next = tokens[idx + 1];
  if (isPunct(prev, ":")) return true;
  if (prev?.kind === "ident" && prev.value === "as") return true;
  return isPunct(prev, "<") && isPunct(next, ">");
}

function isExitCallTail(tokens: readonly Token[], idx: number): boolean {
  return (
    isPunct(tokens[idx + 1], ".") &&
    tokens[idx + 2]?.kind === "ident" &&
    tokens[idx + 2]?.value === "exit" &&
    isPunct(tokens[idx + 3], "(")
  );
}

function isPunct(tok: Token | undefined, value: string): boolean {
  return tok?.kind === "punct" && tok.value === value;
}
