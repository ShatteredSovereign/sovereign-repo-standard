/**
 * Deterministic token-level scanner for silent fail-open catch fallbacks (FM-001 / FM-005).
 *
 * @packageDocumentation
 */

import type { CommentSpan, Token } from "./tokenizer.js";

/** Single deterministic failure-mode finding within a source file. */
export interface FailureModeHit {
  readonly line: number;
  readonly detail: string;
}

interface CatchContext {
  readonly source: string;
  readonly comments: readonly CommentSpan[];
  readonly openTok: Token | undefined;
  readonly closeTok: Token | undefined;
  readonly catchLine: number;
}

const OPT_OUT_FALLBACK_RE = /\b(?:fail-open-ok|intentional-fallback):/i;
const TRUTHY_PASS_KEYS = new Set(["ok", "passed", "valid", "allowed"]);
const ERROR_CODE_HELPERS = new Set(["ENOENT", "EACCES", "isEnoent", "code"]);
const SENSITIVE_TRY_CALLS = new Set([
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "spawn",
  "spawnSync",
  "readdir",
  "readdirSync",
  "glob",
  "walk",
  "scan",
  "audit",
]);

/**
 * Find catch blocks that silently return fail-open fallback values
 * (`[]`, `{}`, `true`, `{ ok: true }`, empty Set/Map, or `null` around subprocess/walker calls)
 * without rethrowing, checking an error code, or declaring `// intentional-fallback:` / `// fail-open-ok:`.
 */
export function findFailOpenCatches(
  source: string,
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
): FailureModeHit[] {
  const hits: FailureModeHit[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]?.kind !== "ident" || tokens[i]?.value !== "catch") continue;
    const hit = inspectCatchAt(source, tokens, comments, i);
    if (hit !== null) hits.push(hit);
  }
  return hits;
}

function inspectCatchAt(
  source: string,
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
  catchIdx: number,
): FailureModeHit | null {
  const span = locateCatchSpan(tokens, catchIdx);
  if (span === null) return null;
  const ctx: CatchContext = {
    source,
    comments,
    openTok: tokens[span.open],
    closeTok: tokens[span.close],
    catchLine: span.line,
  };
  if (hasOptOutComment(ctx)) return null;
  return evaluateCatchBody(tokens, catchIdx, span);
}

function locateCatchSpan(
  tokens: readonly Token[],
  catchIdx: number,
): { readonly open: number; readonly close: number; readonly line: number } | null {
  const open = findCatchOpenBrace(tokens, catchIdx + 1);
  if (open < 0) return null;
  const close = matchBraceForward(tokens, open);
  return close >= 0 ? { open, close, line: tokens[catchIdx]?.line ?? 1 } : null;
}

function evaluateCatchBody(
  tokens: readonly Token[],
  catchIdx: number,
  span: { readonly open: number; readonly close: number; readonly line: number },
): FailureModeHit | null {
  const body = tokens.slice(span.open + 1, span.close);
  if (bodyHasRethrowOrCodeCheck(body)) return null;
  const fallback = detectFallbackReturn(body);
  if (fallback === null) return null;
  if (fallback === "null" && !tryBlockHasSensitiveCall(tokens, catchIdx)) return null;
  return {
    line: span.line,
    detail: `catch silently returns ${fallback} without rethrow or intentional-fallback comment (FM-001/FM-005)`,
  };
}

function hasOptOutComment(ctx: CatchContext): boolean {
  const start = ctx.openTok?.start ?? 0;
  const end = ctx.closeTok?.end ?? 0;
  return ctx.comments.some((c) => {
    const relevant = (c.start >= start && c.end <= end) || c.line === ctx.catchLine - 1 || c.line === ctx.catchLine;
    return relevant && OPT_OUT_FALLBACK_RE.test(ctx.source.slice(c.start, c.end));
  });
}

function bodyHasRethrowOrCodeCheck(body: readonly Token[]): boolean {
  return body.some((tok) => isRethrowOrCodeToken(tok));
}

function isRethrowOrCodeToken(tok: Token): boolean {
  if (tok.kind === "ident") return tok.value === "throw" || ERROR_CODE_HELPERS.has(tok.value);
  return tok.kind === "string" && (tok.value === '"ENOENT"' || tok.value === "'ENOENT'");
}

function detectFallbackReturn(body: readonly Token[]): string | null {
  for (let i = 0; i < body.length; i += 1) {
    if (body[i]?.kind !== "ident" || body[i]?.value !== "return") continue;
    const kind = classifyReturnedExpr(body, i + 1);
    if (kind !== null) return kind;
  }
  return null;
}

function classifyReturnedExpr(body: readonly Token[], idx: number): string | null {
  const t0 = body[idx];
  if (t0 === undefined) return null;
  if (t0.kind === "ident") return classifyIdentReturn(body, idx, t0.value);
  if (t0.value === "[") return body[idx + 1]?.value === "]" ? "[]" : null;
  if (t0.value === "{") return classifyObjectLiteral(body, idx);
  return null;
}

function classifyIdentReturn(body: readonly Token[], idx: number, value: string): string | null {
  if (value === "true" || value === "null") return value;
  if (value === "new") return classifyEmptyCollection(body, idx + 1);
  return null;
}

function classifyObjectLiteral(body: readonly Token[], openIdx: number): string | null {
  if (body[openIdx + 1]?.value === "}") return "{}";
  const closeIdx = matchBraceForward(body, openIdx);
  if (closeIdx < 0) return null;
  for (let i = openIdx + 1; i + 2 < closeIdx; i += 1) {
    if (isTruthyPassEntry(body, i)) return `{ ${body[i]?.value ?? "ok"}: true }`;
  }
  return null;
}

function isTruthyPassEntry(body: readonly Token[], i: number): boolean {
  const key = body[i];
  return (
    key?.kind === "ident" &&
    TRUTHY_PASS_KEYS.has(key.value) &&
    body[i + 1]?.value === ":" &&
    body[i + 2]?.value === "true"
  );
}

function classifyEmptyCollection(body: readonly Token[], ctorIdx: number): string | null {
  const ctor = body[ctorIdx];
  const isCollection = ctor?.kind === "ident" && (ctor.value === "Set" || ctor.value === "Map");
  if (!isCollection) return null;
  return body[ctorIdx + 1]?.value === "(" && body[ctorIdx + 2]?.value === ")" ? `new ${ctor.value}()` : null;
}

function tryBlockHasSensitiveCall(tokens: readonly Token[], catchIdx: number): boolean {
  const tryClose = catchIdx - 1;
  if (tokens[tryClose]?.value !== "}") return false;
  const tryOpen = matchBraceBackward(tokens, tryClose);
  if (tryOpen < 0) return false;
  return tokens.slice(tryOpen + 1, tryClose).some((tok) => tok.kind === "ident" && SENSITIVE_TRY_CALLS.has(tok.value));
}

function findCatchOpenBrace(tokens: readonly Token[], idx: number): number {
  if (tokens[idx]?.value === "{") return idx;
  if (tokens[idx]?.value !== "(") return -1;
  const close = matchParenForward(tokens, idx);
  return close >= 0 && tokens[close + 1]?.value === "{" ? close + 1 : -1;
}

function matchBraceForward(tokens: readonly Token[], openIdx: number): number {
  return matchForward(tokens, openIdx, "{", "}");
}

function matchParenForward(tokens: readonly Token[], openIdx: number): number {
  return matchForward(tokens, openIdx, "(", ")");
}

function matchForward(tokens: readonly Token[], openIdx: number, open: string, close: string): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const v = tokens[i]?.value;
    if (v === open) depth += 1;
    else if (v === close) depth -= 1;
    if (depth === 0) return i;
  }
  return -1;
}

function matchBraceBackward(tokens: readonly Token[], closeIdx: number): number {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i -= 1) {
    const v = tokens[i]?.value;
    if (v === "}") depth += 1;
    else if (v === "{") depth -= 1;
    if (depth === 0) return i;
  }
  return -1;
}
