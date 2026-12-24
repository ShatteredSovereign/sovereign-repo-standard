/**
 * Library purity and functional-core boundary scanners (v0.4.0).
 *
 * purity.library-side-effects, purity.floating-promises, purity.core-io-boundary.
 *
 * @packageDocumentation
 */

import type { Token } from "../analyzer/tokenizer.js";
import { collectModuleRefs, matchDelimiter } from "./model.js";
import type { QualityHit, RepoModel, SourceUnit } from "./model.js";

const CONSOLE_METHODS = new Set(["log", "warn", "error", "info", "debug"]);
const IO_MODULES = new Set([
  "fs", "fs/promises", "child_process", "http", "https", "net", "tls", "dgram", "cluster",
  "node:fs", "node:fs/promises", "node:child_process", "node:http", "node:https", "node:net",
  "node:tls", "node:dgram", "node:cluster",
]);

function isLibrary(model: RepoModel, file: string, cliFiles: readonly string[]): boolean {
  const role = model.roles.get(file);
  return role !== "cli" && !cliFiles.includes(file);
}

function memberAccess(tokens: readonly Token[], i: number): string | null {
  const dot = tokens[i + 1];
  const name = tokens[i + 2];
  if ((dot?.value === "." || dot?.value === "?.") && name?.kind === "ident") return name.value;
  return null;
}

function isMemberAccess(tokens: readonly Token[], i: number): boolean {
  const prev = tokens[i - 1]?.value;
  return prev === "." || prev === "?.";
}

function processDetail(member: string): string | null {
  return member === "exit" || member === "env" ? "process." + member : null;
}

function sideEffectDetail(tokens: readonly Token[], i: number): string | null {
  const tok = tokens[i];
  const member = memberAccess(tokens, i);
  if (tok?.kind !== "ident" || isMemberAccess(tokens, i) || member === null) return null;
  if (tok.value === "process") return processDetail(member);
  if (tok.value === "console") return CONSOLE_METHODS.has(member) ? "console." + member : null;
  return null;
}

/** Find process.exit, console output, and ambient process.env reads in library modules. */
export function findLibrarySideEffects(model: RepoModel, cliFiles: readonly string[]): QualityHit[] {
  const hits: QualityHit[] = [];
  for (const unit of model.src.filter((u) => isLibrary(model, u.file, cliFiles))) {
    for (let i = 0; i < unit.tokens.length; i += 1) {
      const detail = sideEffectDetail(unit.tokens, i);
      if (detail !== null) hits.push({ file: unit.file, line: unit.tokens[i]?.line ?? 1, detail });
    }
  }
  return hits;
}

const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);
const STATEMENT_BOUNDARIES = new Set([";", "{", "}"]);
const HANDLED_HEADS = new Set(["await", "void", "return", "yield", "throw", "case", "const", "let", "var", "function", "async"]);
const HANDLED_INNER = new Set(["=", "=>", "await", "?", ":", ","]);

type ScanStep = "deeper" | "shallower" | "boundary" | "none";

function backwardStep(v: string): ScanStep {
  if (CLOSERS.has(v)) return "deeper";
  if (OPENERS.has(v) || STATEMENT_BOUNDARIES.has(v)) return "boundary";
  return "none";
}

function statementStart(tokens: readonly Token[], from: number): number {
  let depth = 0;
  for (let i = from - 1; i >= 0; i -= 1) {
    const step = backwardStep(tokens[i]?.value ?? "");
    if (step === "deeper") depth += 1;
    else if (step === "boundary" && depth === 0) return i + 1;
    else if (step === "boundary") depth -= 1;
  }
  return 0;
}

function forwardStep(v: string): ScanStep {
  if (OPENERS.has(v)) return "deeper";
  if (CLOSERS.has(v) || v === ";") return "boundary";
  return "none";
}

function statementEnd(tokens: readonly Token[], from: number): number {
  let depth = 0;
  for (let i = from; i < tokens.length; i += 1) {
    const step = forwardStep(tokens[i]?.value ?? "");
    if (step === "deeper") depth += 1;
    else if (step === "boundary" && depth === 0) return i;
    else if (step === "boundary") depth -= 1;
  }
  return tokens.length;
}

function isHandlerName(name: string | undefined): boolean {
  return name === "catch" || name === "finally";
}

type ChainStep = "handled" | "continue" | "stop";

function chainStep(tokens: readonly Token[], i: number): ChainStep {
  const dot = tokens[i]?.value;
  const name = tokens[i + 1]?.value;
  if (dot !== "." && dot !== "?.") return "stop";
  if (isHandlerName(name)) return "handled";
  if (name === "then" && tokens[i + 2]?.value === "(") return "continue";
  return "stop";
}

function chainHandled(tokens: readonly Token[], thenIdx: number, end: number): boolean {
  if (tokens[thenIdx + 1]?.value !== "(") return true;
  let i = matchDelimiter(tokens, thenIdx + 1);
  while (i < end) {
    const step = chainStep(tokens, i);
    if (step !== "continue") return step === "handled";
    i = matchDelimiter(tokens, i + 2);
  }
  return false;
}

function prefixIsHandled(tokens: readonly Token[], start: number, i: number): boolean {
  const head = tokens[start];
  if (head === undefined) return true;
  if (head.kind === "ident" && HANDLED_HEADS.has(head.value)) return true;
  for (let j = start; j < i; j += 1) {
    if (HANDLED_INNER.has(tokens[j]?.value ?? "")) return true;
  }
  return false;
}

function isFloatingThenStatement(tokens: readonly Token[], i: number): boolean {
  if (prefixIsHandled(tokens, statementStart(tokens, i), i)) return false;
  return !chainHandled(tokens, i + 1, statementEnd(tokens, i));
}

function isThenCall(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  const dot = tokens[i - 1]?.value;
  if (tok?.kind !== "ident" || tok.value !== "then") return false;
  return (dot === "." || dot === "?.") && tokens[i + 1]?.value === "(";
}

/** Find `expr.then(...)` statements that are neither awaited, returned, assigned, nor caught. */
export function findFloatingPromises(model: RepoModel): QualityHit[] {
  const hits: QualityHit[] = [];
  for (const unit of model.src) {
    for (let i = 1; i < unit.tokens.length; i += 1) {
      if (isThenCall(unit.tokens, i) && isFloatingThenStatement(unit.tokens, i - 1)) {
        hits.push({ file: unit.file, line: unit.tokens[i]?.line ?? 1, detail: ".then() without await/return/catch" });
      }
    }
  }
  return hits;
}

const PURE_DIR_RE = /(?:^|\/)(?:core|domain|pure)\//;

/** Core modules configured explicitly, or inferred from core/, domain/, or pure/ directories under src/. */
export function coreModules(model: RepoModel, configured: readonly string[]): SourceUnit[] {
  if (configured.length > 0) {
    return model.src.filter((u) =>
      configured.some((c) => u.file === c || u.file.startsWith(c.endsWith("/") ? c : `${c}/`) || u.file.startsWith(`src/${c.replace(/\/$/, "")}/`)),
    );
  }
  return model.src.filter((u) => PURE_DIR_RE.test(u.file) && model.roles.get(u.file) !== "cli");
}

/** Find core modules importing filesystem, process, or network built-ins. */
export function findCoreIoImports(model: RepoModel, configuredCore: readonly string[]): QualityHit[] {
  const hits: QualityHit[] = [];
  for (const unit of coreModules(model, configuredCore)) {
    for (const ref of collectModuleRefs(unit.tokens)) {
      if (IO_MODULES.has(ref.spec)) hits.push({ file: unit.file, line: ref.line, detail: `imports ${ref.spec}` });
    }
  }
  return hits;
}
