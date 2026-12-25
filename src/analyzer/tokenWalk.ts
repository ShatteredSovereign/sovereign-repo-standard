/**
 * Shared bracket matching and line-comment justification helpers for
 * token-level failure-mode scanners.
 *
 * @packageDocumentation
 */

import type { CommentSpan, Token } from "./tokenizer.js";

/** Index of the bracket closing the opener at openIdx, or -1 when unbalanced. */
export function matchForward(tokens: readonly Token[], openIdx: number, open: string, close: string): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const v = tokens[i]?.value;
    if (v === open) depth += 1;
    else if (v === close) depth -= 1;
    if (depth === 0) return i;
  }
  return -1;
}

/** Index of the bracket opening the closer at closeIdx, or -1 when unbalanced. */
export function matchBackward(tokens: readonly Token[], closeIdx: number, open: string, close: string): number {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i -= 1) {
    const v = tokens[i]?.value;
    if (v === close) depth += 1;
    else if (v === open) depth -= 1;
    if (depth === 0) return i;
  }
  return -1;
}

/** True when a comment on the given line or the line above matches the justification pattern. */
export function hasJustificationComment(
  source: string,
  comments: readonly CommentSpan[],
  line: number,
  pattern: RegExp,
): boolean {
  return comments.some(
    (c) => (c.line === line || c.line === line - 1) && pattern.test(source.slice(c.start, c.end)),
  );
}

const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);

function bracketDelta(value: string): number {
  if (OPENERS.has(value)) return 1;
  return CLOSERS.has(value) ? -1 : 0;
}

/** Split a call argument list (token range between parentheses) into [start, end) spans. */
export function splitArguments(tokens: readonly Token[], start: number, end: number): [number, number][] {
  const args: [number, number][] = [];
  let depth = 0;
  let argStart = start;
  for (let i = start; i < end; i += 1) {
    const v = tokens[i]?.value ?? "";
    depth += bracketDelta(v);
    if (v === "," && depth === 0) {
      args.push([argStart, i]);
      argStart = i + 1;
    }
  }
  if (argStart < end) args.push([argStart, end]);
  return args;
}
