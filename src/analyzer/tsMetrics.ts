/**
 * File-level TypeScript/JavaScript structural analyzer.
 *
 * Extracts functions, parameters, LOC, nesting, cyclomatic/cognitive complexity,
 * swallowed catch blocks, explicit any annotations, and process.exit calls.
 *
 * @packageDocumentation
 */

import type { FileMetricSummary, FunctionMetric } from "../types.js";
import { measureFunctionBody } from "./bodyComplexity.js";
import { findExplicitAny, findProcessExitCalls, findSwallowedCatches } from "./hygieneScan.js";
import { tokenizeTs } from "./tokenizer.js";
import type { Token } from "./tokenizer.js";

/** Result of analyzing one source file, including its token stream for import analysis. */
export interface AnalyzedFile {
  readonly summary: FileMetricSummary;
  readonly tokens: readonly Token[];
}

const CONTROL_CALL_KEYWORDS = new Set([
  "if", "for", "while", "switch", "catch", "with", "return", "throw",
  "typeof", "void", "delete", "new", "await", "yield", "super", "import",
]);
const OPEN_DELIMS = new Set(["(", "[", "{", "<"]);
const CLOSE_DELIMS = new Set([")", "]", "}", ">"]);
const DOT_OPS = new Set([".", "?."]);
const ASSIGN_OPS = new Set(["=", ":"]);
const BODY_STOP_OPS = new Set([";", "=>"]);

/** Tokenize and analyze a single TS/JS source file. */
export function analyzeTsFile(file: string, source: string): AnalyzedFile {
  const lex = tokenizeTs(source);
  const functions = extractFunctions(file, lex.tokens, lex.codeLines);
  const fileCognitive = functions.reduce((acc, fn) => acc + fn.cognitive, 0);

  return {
    tokens: lex.tokens,
    summary: {
      file,
      codeLines: lex.codeLines.size,
      fanOut: 0,
      fileCognitive,
      functions,
      swallowedCatchLines: findSwallowedCatches(lex.tokens, lex.comments),
      explicitAnyLines: findExplicitAny(lex.tokens),
      processExitLines: findProcessExitCalls(lex.tokens),
    },
  };
}

function extractFunctions(
  file: string,
  tokens: readonly Token[],
  codeLines: ReadonlySet<number>,
): FunctionMetric[] {
  const out: FunctionMetric[] = [];
  let i = 0;
  while (i < tokens.length) {
    const match = tryMatchFunctionAt(tokens, i);
    if (match === null) {
      i += 1;
      continue;
    }
    const bodyEnd = findMatchingDelim(tokens, match.bodyStart, "{", "}");
    if (bodyEnd < 0) {
      i = match.bodyStart + 1;
      continue;
    }
    const m = measureFunctionBody(tokens, match.bodyStart, bodyEnd, codeLines);
    out.push({
      file,
      name: match.name,
      line: match.line,
      endLine: tokens[bodyEnd]?.line ?? match.line,
      loc: m.loc,
      params: match.params,
      maxNesting: m.maxNesting,
      cyclomatic: m.cyclomatic,
      cognitive: m.cognitive,
    });
    i = bodyEnd + 1;
  }
  return out;
}

interface MatchedFunction {
  readonly name: string;
  readonly line: number;
  readonly params: number;
  readonly bodyStart: number;
}

function tryMatchFunctionAt(tokens: readonly Token[], idx: number): MatchedFunction | null {
  const tok = tokens[idx];
  if (tok === undefined) return null;
  if (tok.kind === "ident" && tok.value === "function") return matchFunctionDecl(tokens, idx);
  if (tok.kind === "punct" && tok.value === "=>") return matchArrowFunction(tokens, idx);
  if (tok.kind === "ident" && !CONTROL_CALL_KEYWORDS.has(tok.value)) return matchMethodDecl(tokens, idx);
  return null;
}

function matchFunctionDecl(tokens: readonly Token[], fnIdx: number): MatchedFunction | null {
  let cursor = fnIdx + 1;
  if (isPunct(tokens[cursor], "*")) cursor += 1;
  const nameTok = tokens[cursor];
  const name = nameTok?.kind === "ident" ? nameTok.value : "<anonymous>";
  if (nameTok?.kind === "ident") cursor += 1;
  return matchParamListAndBody(tokens, cursor, name, tokens[fnIdx]?.line ?? 1);
}

function matchMethodDecl(tokens: readonly Token[], nameIdx: number): MatchedFunction | null {
  const prev = tokens[nameIdx - 1];
  if (prev?.kind === "punct" && DOT_OPS.has(prev.value)) return null;
  if (prev?.kind === "ident" && prev.value === "function") return null;
  const name = tokens[nameIdx]?.value ?? "<method>";
  return matchParamListAndBody(tokens, nameIdx + 1, name, tokens[nameIdx]?.line ?? 1);
}

function matchParamListAndBody(
  tokens: readonly Token[],
  startIdx: number,
  name: string,
  line: number,
): MatchedFunction | null {
  const openParen = skipTypeParams(tokens, startIdx);
  if (!isPunct(tokens[openParen], "(")) return null;
  const closeParen = findMatchingDelim(tokens, openParen, "(", ")");
  if (closeParen < 0) return null;
  const bodyStart = findFunctionBodyBrace(tokens, closeParen + 1);
  if (bodyStart < 0) return null;
  return { name, line, params: countParams(tokens, openParen, closeParen), bodyStart };
}

function matchArrowFunction(tokens: readonly Token[], arrowIdx: number): MatchedFunction | null {
  const bodyStart = arrowIdx + 1;
  if (!isPunct(tokens[bodyStart], "{")) return null;
  const paramsInfo = findArrowParams(tokens, arrowIdx);
  if (paramsInfo === null) return null;
  return {
    name: inferAssignedName(tokens, paramsInfo.startIdx),
    line: tokens[paramsInfo.startIdx]?.line ?? tokens[arrowIdx]?.line ?? 1,
    params: paramsInfo.params,
    bodyStart,
  };
}

function findArrowParams(
  tokens: readonly Token[],
  arrowIdx: number,
): { startIdx: number; params: number } | null {
  const cursor = arrowIdx - 1;
  const closeParen = walkBackToArrowCloseParen(tokens, cursor);
  if (closeParen >= 0) {
    const openParen = findMatchingOpenDelim(tokens, closeParen, "(", ")");
    if (openParen < 0) return null;
    return { startIdx: openParen, params: countParams(tokens, openParen, closeParen) };
  }
  return tokens[cursor]?.kind === "ident" ? { startIdx: cursor, params: 1 } : null;
}

const ARROW_WALK_STOP = new Set([";", "="]);

function walkBackToArrowCloseParen(tokens: readonly Token[], idx: number): number {
  if (isPunct(tokens[idx], ")")) return idx;
  let depth = 0;
  const minIdx = Math.max(0, idx - 40);
  for (let i = idx; i >= minIdx; i -= 1) {
    const v = tokens[i]?.value ?? "";
    depth += delimDeltaReverse(v);
    if (isReturnTypeColon(tokens, i, depth, v)) return i - 1;
    if (depth < 0 || ARROW_WALK_STOP.has(v)) return -1;
  }
  return -1;
}

function isReturnTypeColon(tokens: readonly Token[], i: number, depth: number, v: string): boolean {
  return depth === 0 && v === ":" && isPunct(tokens[i - 1], ")");
}

function inferAssignedName(tokens: readonly Token[], startIdx: number): string {
  let i = startIdx - 1;
  if (tokens[i]?.kind === "ident" && tokens[i]?.value === "async") i -= 1;
  const op = tokens[i];
  if (op?.kind === "punct" && ASSIGN_OPS.has(op.value)) {
    const prev = tokens[i - 1];
    if (prev?.kind === "ident") return prev.value;
  }
  return "<arrow>";
}

function skipTypeParams(tokens: readonly Token[], startIdx: number): number {
  if (!isPunct(tokens[startIdx], "<")) return startIdx;
  const close = findMatchingDelim(tokens, startIdx, "<", ">");
  return close >= 0 ? close + 1 : startIdx;
}

function findFunctionBodyBrace(tokens: readonly Token[], startIdx: number): number {
  let depth = 0;
  for (let i = startIdx; i < tokens.length; i += 1) {
    const v = tokens[i]?.value ?? "";
    if (depth === 0 && v === "{") return i;
    if (depth === 0 && BODY_STOP_OPS.has(v)) return -1;
    depth = Math.max(0, depth + delimDeltaForward(v));
  }
  return -1;
}

function countParams(tokens: readonly Token[], openIdx: number, closeIdx: number): number {
  if (closeIdx <= openIdx + 1) return 0;
  const raw = countTopLevelCommas(tokens, openIdx + 1, closeIdx) + 1;
  const first = tokens[openIdx + 1];
  const isThis = first?.kind === "ident" && first.value === "this";
  return isThis ? Math.max(0, raw - 1) : raw;
}

function countTopLevelCommas(tokens: readonly Token[], start: number, end: number): number {
  let commas = 0;
  let depth = 0;
  for (let i = start; i < end; i += 1) {
    const v = tokens[i]?.value ?? "";
    const delta = delimDeltaForward(v);
    if (delta !== 0) depth = Math.max(0, depth + delta);
    else if (depth === 0 && v === "," && i + 1 < end) commas += 1;
  }
  return commas;
}

function findMatchingDelim(
  tokens: readonly Token[],
  openIdx: number,
  openVal: string,
  closeVal: string,
): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    const v = tokens[i]?.value;
    if (v === openVal) depth += 1;
    else if (v === closeVal) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingOpenDelim(
  tokens: readonly Token[],
  closeIdx: number,
  openVal: string,
  closeVal: string,
): number {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i -= 1) {
    const v = tokens[i]?.value;
    if (v === closeVal) depth += 1;
    else if (v === openVal) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isPunct(tok: Token | undefined, value: string): boolean {
  return tok?.kind === "punct" && tok.value === value;
}

function delimDeltaForward(v: string): number {
  if (OPEN_DELIMS.has(v)) return 1;
  if (CLOSE_DELIMS.has(v)) return -1;
  return 0;
}

function delimDeltaReverse(v: string): number {
  if (CLOSE_DELIMS.has(v)) return 1;
  if (OPEN_DELIMS.has(v)) return -1;
  return 0;
}
