/**
 * Deterministic token-level scanner for bare `git ls-files` invocations
 * missing `--others --exclude-standard` (FM-002).
 *
 * @packageDocumentation
 */

import type { FailureModeHit } from "./failOpenScan.js";
import type { CommentSpan, Token } from "./tokenizer.js";

const TRACKED_ONLY_RE = /\btracked-only:/i;
const GIT_LS_FILES_CMD_RE = /(?:^|[;&|]\s*)git\s+ls-files(?:\s|$)/;
const GIT_LS_FILES_PROSE_RE =
  /\bgit\s+ls-files\s+(?:failed|error|errors|succeeds|output|in|returns|returned|did|does|must|should|cannot)\b/i;

/**
 * Find `git ls-files` invocations that omit `--others` and `--exclude-standard`
 * without explicit `--staged` scoping or a `// tracked-only:` rationale comment (FM-002).
 */
export function findUnsafeGitLsFiles(
  source: string,
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
): FailureModeHit[] {
  const hits: FailureModeHit[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const hit = inspectTokenAt(source, tokens, comments, i);
    if (hit !== null) hits.push(hit);
  }
  return hits;
}

function inspectTokenAt(
  source: string,
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
  idx: number,
): FailureModeHit | null {
  const tok = tokens[idx];
  if (tok === undefined) return null;
  if (tok.kind === "punct" && tok.value === "[") {
    return inspectGitArgArray(source, tokens, comments, idx);
  }
  if (tok.kind === "string") {
    return inspectGitCommandString(source, tok, comments);
  }
  return null;
}

function inspectGitArgArray(
  source: string,
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
  openIdx: number,
): FailureModeHit | null {
  const closeIdx = matchBracketForward(tokens, openIdx);
  if (closeIdx < 0) return null;
  const strs = collectArrayStrings(tokens, openIdx + 1, closeIdx);
  if (!isGitLsFilesArgList(strs)) return null;
  const line = tokens[openIdx]?.line ?? 1;
  if (isScopedArgList(strs) || hasTrackedOnlyComment(source, comments, line)) return null;
  return {
    line,
    detail: 'git ls-files argument list omits "--others" and "--exclude-standard" (FM-002)',
  };
}

function isScopedArgList(strs: readonly string[]): boolean {
  return strs.includes("--staged") || (strs.includes("--others") && strs.includes("--exclude-standard"));
}

function collectArrayStrings(tokens: readonly Token[], start: number, end: number): string[] {
  const out: string[] = [];
  for (let i = start; i < end; i += 1) {
    const t = tokens[i];
    if (t?.kind === "string") out.push(unquote(t.value));
  }
  return out;
}

function isGitLsFilesArgList(strs: readonly string[]): boolean {
  return strs[0] === "ls-files" || (strs[0] === "git" && strs[1] === "ls-files");
}

function inspectGitCommandString(
  source: string,
  tok: Token,
  comments: readonly CommentSpan[],
): FailureModeHit | null {
  const raw = unquote(tok.value);
  if (!GIT_LS_FILES_CMD_RE.test(raw) || GIT_LS_FILES_PROSE_RE.test(raw)) return null;
  if (isScopedCommand(raw) || hasTrackedOnlyComment(source, comments, tok.line)) return null;
  return {
    line: tok.line,
    detail: 'git ls-files command omits "--others --exclude-standard" (FM-002)',
  };
}

function isScopedCommand(raw: string): boolean {
  return raw.includes("--staged") || (raw.includes("--others") && raw.includes("--exclude-standard"));
}

function hasTrackedOnlyComment(source: string, comments: readonly CommentSpan[], line: number): boolean {
  return comments.some(
    (c) => (c.line === line || c.line === line - 1) && TRACKED_ONLY_RE.test(source.slice(c.start, c.end)),
  );
}

function matchBracketForward(tokens: readonly Token[], openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const v = tokens[i]?.value;
    if (v === "[") depth += 1;
    else if (v === "]") depth -= 1;
    if (depth === 0) return i;
  }
  return -1;
}

function unquote(raw: string): string {
  if (raw.length < 2) return raw;
  const first = raw[0];
  const last = raw[raw.length - 1];
  const isQuoted = (first === '"' && last === '"') || (first === "'" && last === "'") || (first === "`" && last === "`");
  return isQuoted ? raw.slice(1, -1) : raw;
}
