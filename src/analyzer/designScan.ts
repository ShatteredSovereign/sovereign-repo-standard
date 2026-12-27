/**
 * Ousterhout deep-module and anti-slop static design analyzer.
 *
 * Detects shallow modules, micro-file signals, and public-API information
 * leakage, and delegates pass-through wrapper scanning to passthroughScan.
 *
 * @packageDocumentation
 */

import { DEFAULT_SOURCE_ROOTS, isRootIndexFile } from "../sourceRoots.js";
import type { FileMetricSummary } from "../types.js";
import { findPassthroughWrappers, skipBalanced } from "./passthroughScan.js";
import type { PassthroughWrapper } from "./passthroughScan.js";
import type { Token } from "./tokenizer.js";

export type { PassthroughWrapper } from "./passthroughScan.js";

/** Detected public-API information leakage issue. */
export interface ApiLeakageIssue {
  readonly file: string;
  readonly line: number;
  readonly reason: string;
}

/** Structural design metrics extracted for one src/ file. */
export interface DesignFileSummary {
  readonly file: string;
  readonly codeLines: number;
  readonly isBarrel: boolean;
  readonly isTypeOnly: boolean;
  readonly isEntrypoint: boolean;
  readonly exportedSymbols: number;
  readonly exportedFnCount: number;
  readonly avgExportedFnLoc: number;
  readonly passthroughWrappers: readonly PassthroughWrapper[];
  readonly apiLeakageIssues: readonly ApiLeakageIssue[];
}

const BARREL_FILE_RE = /(?:^|\/)index\.[cm]?[jt]sx?$/;
const TYPES_FILE_RE = /(?:^|\/)types\.[cm]?ts$/;
const ENTRYPOINT_FILE_RE = /(?:^|\/)(?:bin|index|types)\.[cm]?[jt]sx?$/;
const INTERNAL_TARGET_RE = /(?:^|\/)(?:internal|_[^/]+)/;
const RUNTIME_DECL_KEYWORDS = new Set(["function", "class", "const", "let", "var", "enum"]);

/** Analyze a tokenized src/ file for Ousterhout design and anti-slop signals. */
export function analyzeDesignFile(
  file: string,
  tokens: readonly Token[],
  summary: FileMetricSummary,
  sourceRoots: readonly string[] = DEFAULT_SOURCE_ROOTS,
): DesignFileSummary {
  const isBarrel = BARREL_FILE_RE.test(file) || isPureReexportFile(tokens);
  const isTypeOnly = TYPES_FILE_RE.test(file) || isTypeOnlyTokens(tokens);
  const isEntrypoint = ENTRYPOINT_FILE_RE.test(file);
  const exportsInfo = countExportedRuntimeSurface(tokens, summary);
  const passthroughWrappers = isBarrel || isTypeOnly ? [] : findPassthroughWrappers(file, tokens);
  const apiLeakageIssues = findApiLeakage(file, tokens, sourceRoots);

  return {
    file,
    codeLines: summary.codeLines,
    isBarrel,
    isTypeOnly,
    isEntrypoint,
    exportedSymbols: exportsInfo.exportedSymbols,
    exportedFnCount: exportsInfo.exportedFnCount,
    avgExportedFnLoc: exportsInfo.avgExportedFnLoc,
    passthroughWrappers,
    apiLeakageIssues,
  };
}

function isPureReexportFile(tokens: readonly Token[]): boolean {
  let depth = 0;
  let hasReexport = false;
  for (const tok of tokens) {
    depth = updateBraceDepth(depth, tok);
    if (depth !== 0 || tok.kind !== "ident") continue;
    if (RUNTIME_DECL_KEYWORDS.has(tok.value)) return false;
    if (tok.value === "export") hasReexport = true;
  }
  return hasReexport;
}

function isTypeOnlyTokens(tokens: readonly Token[]): boolean {
  let depth = 0;
  for (const tok of tokens) {
    depth = updateBraceDepth(depth, tok);
    if (depth === 0 && tok.kind === "ident" && RUNTIME_DECL_KEYWORDS.has(tok.value)) {
      return false;
    }
  }
  return true;
}

function countExportedRuntimeSurface(
  tokens: readonly Token[],
  summary: FileMetricSummary,
): { readonly exportedSymbols: number; readonly exportedFnCount: number; readonly avgExportedFnLoc: number } {
  const exportedFnLines = new Set<number>();
  let exportedSymbols = 0;
  let depth = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === undefined) break;
    depth = updateBraceDepth(depth, tok);
    if (depth !== 0 || !isIdent(tok, "export")) continue;
    const kind = classifyExportAt(tokens, i);
    if (kind === "none") continue;
    exportedSymbols += 1;
    if (kind === "function") exportedFnLines.add(tok.line);
  }
  const exportedFns = summary.functions.filter((fn) => exportedFnLines.has(fn.line));
  const totalLoc = exportedFns.reduce((acc, fn) => acc + fn.loc, 0);
  const avgExportedFnLoc = exportedFns.length === 0 ? 0 : totalLoc / exportedFns.length;
  return { exportedSymbols, exportedFnCount: exportedFns.length, avgExportedFnLoc };
}

function classifyExportAt(tokens: readonly Token[], idx: number): "function" | "value" | "none" {
  let cursor = idx + 1;
  if (isIdent(tokens[cursor], "default")) cursor += 1;
  if (isIdent(tokens[cursor], "async")) cursor += 1;
  const next = tokens[cursor];
  if (next?.kind !== "ident") return "none";
  if (next.value === "function") return "function";
  return RUNTIME_DECL_KEYWORDS.has(next.value) ? "value" : "none";
}

function findApiLeakage(
  file: string,
  tokens: readonly Token[],
  sourceRoots: readonly string[],
): ApiLeakageIssue[] {
  const issues: ApiLeakageIssue[] = [];
  if (isRootIndexFile(file, sourceRoots)) collectBarrelLeakage(file, tokens, issues);
  collectUntypedOptionBags(file, tokens, issues);
  return issues;
}

function collectBarrelLeakage(
  file: string,
  tokens: readonly Token[],
  issues: ApiLeakageIssue[],
): void {
  for (let i = 0; i < tokens.length; i += 1) {
    if (isIdent(tokens[i], "export")) {
      inspectExportStatement(file, tokens, i, issues);
    }
  }
}

function inspectExportStatement(
  file: string,
  tokens: readonly Token[],
  idx: number,
  issues: ApiLeakageIssue[],
): void {
  if (isPunct(tokens[idx + 1], "*")) {
    issues.push({
      file,
      line: tokens[idx]?.line ?? 1,
      reason: "Wildcard re-export (export * from) leaks internal module symbols",
    });
    return;
  }
  const target = findExportFromTarget(tokens, idx);
  if (target !== null && INTERNAL_TARGET_RE.test(target.clean)) {
    issues.push({
      file,
      line: target.line,
      reason: `Re-exports from internal module path (${target.raw})`,
    });
  }
}

function findExportFromTarget(
  tokens: readonly Token[],
  exportIdx: number,
): { readonly line: number; readonly raw: string; readonly clean: string } | null {
  const limit = Math.min(tokens.length, exportIdx + 40);
  for (let j = exportIdx + 1; j < limit; j += 1) {
    const tok = tokens[j];
    if (tok === undefined || isPunct(tok, ";")) return null;
    if (isIdent(tok, "from") && tokens[j + 1]?.kind === "string") {
      const raw = tokens[j + 1]?.value ?? "";
      return { line: tok.line, raw, clean: raw.slice(1, -1) };
    }
  }
  return null;
}

function collectUntypedOptionBags(
  file: string,
  tokens: readonly Token[],
  issues: ApiLeakageIssue[],
): void {
  let depth = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === undefined) break;
    depth = updateBraceDepth(depth, tok);
    if (depth !== 0 || !isIdent(tok, "export")) continue;
    const fnIdx = resolveExportedFnIndex(tokens, i);
    if (fnIdx >= 0) scanExportedFnParamsForUntypedBags(file, tokens, fnIdx, issues);
  }
}

function resolveExportedFnIndex(tokens: readonly Token[], exportIdx: number): number {
  const next = isIdent(tokens[exportIdx + 1], "async") ? exportIdx + 2 : exportIdx + 1;
  return isIdent(tokens[next], "function") ? next : -1;
}

function scanExportedFnParamsForUntypedBags(
  file: string,
  tokens: readonly Token[],
  fnIdx: number,
  issues: ApiLeakageIssue[],
): void {
  const bounds = findExportedParamRange(tokens, fnIdx + 2);
  if (bounds === null) return;
  for (let i = bounds.open + 1; i < bounds.close; i += 1) {
    if (isUntypedRecordBag(tokens, i)) {
      issues.push({
        file,
        line: tokens[i]?.line ?? 1,
        reason: "Exported function accepts an untyped Record<string, unknown|any> bag",
      });
    }
  }
}

function findExportedParamRange(
  tokens: readonly Token[],
  start: number,
): { readonly open: number; readonly close: number } | null {
  let cursor = start;
  if (isPunct(tokens[cursor], "<")) {
    const end = skipBalanced(tokens, cursor, "<", ">");
    if (end < 0) return null;
    cursor = end + 1;
  }
  if (!isPunct(tokens[cursor], "(")) return null;
  const close = skipBalanced(tokens, cursor, "(", ")");
  return close < 0 ? null : { open: cursor, close };
}

function isUntypedRecordBag(tokens: readonly Token[], idx: number): boolean {
  if (!isIdent(tokens[idx], "Record")) return false;
  if (!isPunct(tokens[idx + 1], "<") || !isIdent(tokens[idx + 2], "string")) return false;
  if (!isPunct(tokens[idx + 3], ",")) return false;
  return isIdent(tokens[idx + 4], "unknown") || isIdent(tokens[idx + 4], "any");
}

function updateBraceDepth(depth: number, tok: Token): number {
  if (tok.kind !== "punct") return depth;
  if (tok.value === "{") return depth + 1;
  if (tok.value === "}") return Math.max(0, depth - 1);
  return depth;
}

function isIdent(tok: Token | undefined, val: string): boolean {
  return tok?.kind === "ident" && tok.value === val;
}

function isPunct(tok: Token | undefined, val: string): boolean {
  return tok?.kind === "punct" && tok.value === val;
}
