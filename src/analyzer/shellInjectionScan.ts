/**
 * Deterministic token-level scanner for shell command injection sinks (FM-010).
 *
 * Flags `exec`/`execSync` calls bound to `child_process` whose command is not a
 * static string, and `spawn`/`execFile`/`fork` family calls whose options enable
 * a shell. Uses the repository's zero-dependency tokenizer (the same lexical
 * approach as `architecture.fail-open-fallback`) rather than adding the
 * TypeScript compiler as a runtime dependency.
 *
 * @packageDocumentation
 */

import type { FailureModeHit } from "./failOpenScan.js";
import { collectChildProcessBindings, isChildProcessModule } from "./childProcessBindings.js";
import type { ChildProcessBindings } from "./childProcessBindings.js";
import { hasJustificationComment, matchBackward, matchForward, splitArguments } from "./tokenWalk.js";
import { inspectShellOption } from "./shellOptions.js";
import type { CommentSpan, Token } from "./tokenizer.js";

const SHELL_COMMAND_FNS = new Set(["exec", "execSync"]);
const SHELL_OPTION_FNS = new Set(["spawn", "spawnSync", "execFile", "execFileSync", "fork"]);
const OPT_OUT_RE = /\bshell-injection-ok:\s*\S/i;

interface ScanUnit {
  readonly source: string;
  readonly tokens: readonly Token[];
  readonly comments: readonly CommentSpan[];
}

/** Find shell-injection sinks in one tokenized source file (FM-010). */
export function findShellInjectionSinks(
  source: string,
  tokens: readonly Token[],
  comments: readonly CommentSpan[],
): FailureModeHit[] {
  const unit: ScanUnit = { source, tokens, comments };
  const bindings = collectChildProcessBindings(tokens);
  const hits: FailureModeHit[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const hit = inspectCallAt(unit, bindings, i);
    if (hit !== null && !hasJustificationComment(unit.source, unit.comments, tokens[i]?.line ?? 1, OPT_OUT_RE)) hits.push(hit);
  }
  return hits;
}

function inspectCallAt(unit: ScanUnit, b: ChildProcessBindings, i: number): FailureModeHit | null {
  const tokens = unit.tokens;
  const indirect = inspectIndirectCall(tokens, b, i);
  if (indirect !== undefined) return indirect;
  const openParen = callOpenParen(tokens, i);
  if (openParen < 0 || isCalleeDeclaration(tokens, i)) return null;
  const fn = resolveCallee(tokens, b, i);
  if (fn === null) return null;
  return inspectResolvedCall(tokens, { fn, openParen, line: tokens[i]?.line ?? 1, commandArg: 0 });
}

/**
 * Indirect invocations that do not place `(` immediately after the callee:
 * `(execSync)(cmd)`, `(0, execSync)(cmd)`, `execSync.call(null, cmd)`,
 * `execSync.apply(null, [cmd])`, and `execSync.bind(null)(cmd)`.
 * Returns undefined when this token is not one of those forms.
 */
function inspectIndirectCall(
  tokens: readonly Token[],
  b: ChildProcessBindings,
  i: number,
): FailureModeHit | null | undefined {
  const grouped = groupedCalleeIndex(tokens, i);
  if (grouped >= 0) return inspectGroupedCall(tokens, b, grouped, i);
  return inspectMethodInvocation(tokens, b, i);
}

function groupedCalleeIndex(tokens: readonly Token[], closeIdx: number): number {
  if (tokens[closeIdx]?.value !== ")" || tokens[closeIdx + 1]?.value !== "(") return -1;
  const callee = closeIdx - 1;
  if (tokens[callee]?.kind !== "ident") return -1;
  const open = matchBackward(tokens, closeIdx, "(", ")");
  if (open < 0 || !isGroupedCallee(tokens, open, callee)) return -1;
  return callee;
}

function isGroupedCallee(tokens: readonly Token[], open: number, callee: number): boolean {
  if (callee === open + 1) return true;
  return tokens[callee - 1]?.value === ",";
}

function inspectGroupedCall(
  tokens: readonly Token[],
  b: ChildProcessBindings,
  callee: number,
  closeIdx: number,
): FailureModeHit | null {
  const fn = resolveCallee(tokens, b, callee);
  if (fn === null || isCalleeDeclaration(tokens, callee)) return null;
  return inspectResolvedCall(tokens, { fn, openParen: closeIdx + 1, line: tokens[callee]?.line ?? 1, commandArg: 0 });
}

function inspectMethodInvocation(
  tokens: readonly Token[],
  b: ChildProcessBindings,
  i: number,
): FailureModeHit | null | undefined {
  const method = invocationMethod(tokens, i);
  if (method === null) return undefined;
  const fn = resolveCallee(tokens, b, i);
  if (fn === null) return undefined;
  if (method === "bind") return inspectBoundCall(tokens, fn, i);
  const openParen = methodOpenParen(tokens, i);
  if (openParen < 0) return undefined;
  const skip = method === "apply" ? -1 : 1;
  return inspectResolvedCall(tokens, { fn, openParen, line: tokens[i]?.line ?? 1, commandArg: skip });
}

function invocationMethod(tokens: readonly Token[], i: number): string | null {
  if (tokens[i + 1]?.value !== "." && tokens[i + 1]?.value !== "?.") return null;
  const method = tokens[i + 2]?.value ?? "";
  if (method === "call" || method === "apply" || method === "bind") return method;
  return null;
}

function methodOpenParen(tokens: readonly Token[], i: number): number {
  if (tokens[i + 3]?.value === "(") return i + 3;
  if (tokens[i + 3]?.value === "?." && tokens[i + 4]?.value === "(") return i + 4;
  return -1;
}

function inspectBoundCall(tokens: readonly Token[], fn: string, i: number): FailureModeHit | null {
  const bindOpen = methodOpenParen(tokens, i);
  if (bindOpen < 0) return null;
  const bindClose = matchForward(tokens, bindOpen, "(", ")");
  if (bindClose < 0 || tokens[bindClose + 1]?.value !== "(") return null;
  return inspectResolvedCall(tokens, { fn, openParen: bindClose + 1, line: tokens[i]?.line ?? 1, commandArg: 0 });
}

interface ResolvedCall {
  readonly fn: string;
  readonly openParen: number;
  readonly line: number;
  readonly commandArg: number;
}

function inspectResolvedCall(tokens: readonly Token[], call: ResolvedCall): FailureModeHit | null {
  const { fn, openParen, line, commandArg } = call;
  const close = matchForward(tokens, openParen, "(", ")");
  if (close < 0) return null;
  const args = splitArguments(tokens, openParen + 1, close);
  if (SHELL_COMMAND_FNS.has(fn)) return inspectShellCommand(tokens, commandArgs(tokens, args, commandArg), fn, line);
  return inspectShellOption(tokens, args, fn, line);
}

/** commandArg 1 skips the thisArg of `.call`; -1 means `.apply`, whose command is the first array element. */
function commandArgs(
  tokens: readonly Token[],
  args: readonly (readonly [number, number])[],
  commandArg: number,
): readonly (readonly [number, number])[] {
  if (commandArg === 0) return args;
  if (commandArg === 1) return args.slice(1);
  return applyCommandArg(tokens, args[1]);
}

function applyCommandArg(
  tokens: readonly Token[],
  list: readonly [number, number] | undefined,
): readonly (readonly [number, number])[] {
  if (list === undefined || tokens[list[0]]?.value !== "[") return [];
  const close = matchForward(tokens, list[0], "[", "]");
  if (close < 0) return [];
  const inner = splitArguments(tokens, list[0] + 1, close);
  return inner.length === 0 ? [] : [inner[0] ?? [0, 0]];
}

function isCalleeDeclaration(tokens: readonly Token[], i: number): boolean {
  return tokens[i - 1]?.value === "function";
}

function resolveCallee(tokens: readonly Token[], b: ChildProcessBindings, i: number): string | null {
  const tok = tokens[i];
  if (tok?.value === "]") return computedCalleeName(tokens, b, i);
  if (tok?.kind !== "ident") return null;
  const prev = tokens[i - 1]?.value;
  if (prev === "." || prev === "?.") return resolveMemberCallee(tokens, b, i);
  if (prev === "new") return null;
  return b.named.get(tok.value) ?? null;
}

function resolveMemberCallee(tokens: readonly Token[], b: ChildProcessBindings, i: number): string | null {
  const name = tokens[i]?.value ?? "";
  if (!SHELL_COMMAND_FNS.has(name) && !SHELL_OPTION_FNS.has(name)) return null;
  if (isChildProcessRequireCall(tokens, i - 2)) return name;
  const recv = tokens[i - 2];
  if (recv?.kind === "ident" && b.namespaces.has(recv.value)) return name;
  return computedNamespaceMember(tokens, b, i) ? name : null;
}

function isShellFunctionName(name: string): boolean {
  return SHELL_COMMAND_FNS.has(name) || SHELL_OPTION_FNS.has(name);
}

function computedCalleeName(tokens: readonly Token[], b: ChildProcessBindings, i: number): string | null {
  if (tokens[i - 1]?.kind !== "string" || !computedNamespaceMember(tokens, b, i)) return null;
  return tokens[i - 1]?.value.slice(1, -1) ?? null;
}

function computedNamespaceMember(tokens: readonly Token[], b: ChildProcessBindings, i: number): boolean {
  // cp["execSync"](...) or cp?.["execSync"](...)
  if (tokens[i - 1]?.kind !== "string") return false;
  if (!isShellFunctionName(tokens[i - 1]?.value.slice(1, -1) ?? "")) return false;
  if (tokens[i - 2]?.value !== "[") return false;
  const recvIdx = tokens[i - 3]?.value === "?." ? i - 4 : i - 3;
  const recv = tokens[recvIdx];
  return recv?.kind === "ident" && b.namespaces.has(recv.value);
}

/** Index of the `(` that opens a call, allowing optional-call `?.(` syntax, or -1. */
function callOpenParen(tokens: readonly Token[], i: number): number {
  if (tokens[i + 1]?.value === "(") return i + 1;
  if (tokens[i + 1]?.value === "?." && tokens[i + 2]?.value === "(") return i + 2;
  return -1;
}

function isChildProcessRequireCall(tokens: readonly Token[], recvIdx: number): boolean {
  // Matches require("child_process").exec(...)
  if (tokens[recvIdx]?.value !== ")" || tokens[recvIdx - 1]?.kind !== "string") return false;
  if (!isChildProcessModule(tokens[recvIdx - 1])) return false;
  return tokens[recvIdx - 2]?.value === "(" && tokens[recvIdx - 3]?.value === "require";
}

function inspectShellCommand(
  tokens: readonly Token[],
  args: readonly (readonly [number, number])[],
  fn: string,
  line: number,
): FailureModeHit | null {
  const first = args[0];
  if (first !== undefined && isStaticCommand(tokens, first[0], first[1])) return null;
  return { line, detail: `${fn}() command is not a static string literal (FM-010)` };
}

function isStaticCommand(tokens: readonly Token[], start: number, end: number): boolean {
  let s = start;
  let e = end;
  while (e - s >= 2 && tokens[s]?.value === "(" && matchForward(tokens, s, "(", ")") === e - 1) {
    s += 1;
    e -= 1;
  }
  if (e - s !== 1) return false;
  const tok = tokens[s];
  if (tok?.kind !== "string") return false;
  return !tok.value.startsWith("`") || tok.value.endsWith("`");
}

