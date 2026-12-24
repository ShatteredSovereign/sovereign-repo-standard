/**
 * Structural nesting, cyclomatic complexity, and Sonar-style cognitive
 * complexity measurement for a single tokenized function body.
 *
 * @packageDocumentation
 */

import type { Token } from "./tokenizer.js";

/** Measured complexity metrics for one function body. */
export interface BodyMetrics {
  readonly loc: number;
  readonly maxNesting: number;
  readonly cyclomatic: number;
  readonly cognitive: number;
}

type BlockKind = "root" | "control" | "hybrid" | "nestedFn" | "plain";

interface BodyState {
  readonly tokens: readonly Token[];
  readonly endIdx: number;
  idx: number;
  parenDepth: number;
  nesting: number;
  maxNesting: number;
  cyclomatic: number;
  cognitive: number;
  pendingBlock: BlockKind | null;
  lastLogical: string | null;
  readonly braceStack: BlockKind[];
}

const LOOP_KEYWORDS = new Set(["for", "while", "do"]);
const LOGICAL_OPS = new Set(["&&", "||", "??"]);
const LOGICAL_RESET_PUNCT = new Set([";", "{", "}", ",", "=>"]);
const LOGICAL_RESET_KW = new Set(["return", "throw", "if", "for", "while", "switch", "case", "const", "let", "var"]);
const NON_TERNARY_NEXT = new Set([":", ",", ")", "=", ";", "]"]);

/** Measure LOC, max nesting depth, cyclomatic, and cognitive complexity of a function body. */
export function measureFunctionBody(
  tokens: readonly Token[],
  bodyStart: number,
  bodyEnd: number,
  codeLines: ReadonlySet<number>,
): BodyMetrics {
  const st: BodyState = {
    tokens,
    endIdx: bodyEnd,
    idx: bodyStart + 1,
    parenDepth: 0,
    nesting: 0,
    maxNesting: 0,
    cyclomatic: 1,
    cognitive: 0,
    pendingBlock: null,
    lastLogical: null,
    braceStack: ["root"],
  };

  while (st.idx < st.endIdx) {
    stepBodyToken(st);
    st.idx += 1;
  }

  const startLine = tokens[bodyStart]?.line ?? 1;
  const endLine = tokens[bodyEnd]?.line ?? startLine;
  const loc = countLinesInRange(codeLines, startLine, endLine);
  return { loc, maxNesting: st.maxNesting, cyclomatic: st.cyclomatic, cognitive: st.cognitive };
}

function stepBodyToken(st: BodyState): void {
  const tok = st.tokens[st.idx];
  if (tok === undefined) return;
  if (tok.kind === "punct") {
    handlePunct(st, tok);
    return;
  }
  if (tok.kind === "ident") {
    handleKeyword(st, tok.value);
  }
}

function handlePunct(st: BodyState, tok: Token): void {
  const val = tok.value;
  if (val === "{") {
    pushBrace(st);
    return;
  }
  if (val === "}") {
    popBrace(st);
    return;
  }
  if (val === "=>") {
    st.pendingBlock = "nestedFn";
    st.lastLogical = null;
    return;
  }
  handleOperatorPunct(st, val);
}

function handleOperatorPunct(st: BodyState, val: string): void {
  if (val === "(" || val === ")") {
    updateParenDepth(st, val);
    return;
  }
  if (LOGICAL_OPS.has(val)) {
    recordLogicalOp(st, val);
    return;
  }
  handleTernaryOrReset(st, val);
}

function handleTernaryOrReset(st: BodyState, val: string): void {
  if (val === "?" && isTernaryQuestion(st.tokens, st.idx)) {
    st.cyclomatic += 1;
    st.cognitive += 1 + st.nesting;
    return;
  }
  if (LOGICAL_RESET_PUNCT.has(val)) st.lastLogical = null;
  if (val === ";" && st.parenDepth === 0) st.pendingBlock = null;
}

function updateParenDepth(st: BodyState, val: string): void {
  if (val === "(") st.parenDepth += 1;
  else if (st.parenDepth > 0) st.parenDepth -= 1;
}

function handleKeyword(st: BodyState, kw: string): void {
  if (LOGICAL_RESET_KW.has(kw)) {
    st.lastLogical = null;
  }
  if (kw === "else") {
    handleElse(st);
    return;
  }
  if (kw === "if") {
    st.cyclomatic += 1;
    st.cognitive += 1 + st.nesting;
    st.pendingBlock = "control";
    return;
  }
  if (LOOP_KEYWORDS.has(kw)) {
    st.cyclomatic += 1;
    st.cognitive += 1 + st.nesting;
    st.pendingBlock = "control";
    return;
  }
  handleSecondaryKeyword(st, kw);
}

function handleSecondaryKeyword(st: BodyState, kw: string): void {
  if (kw === "switch") {
    st.cognitive += 1 + st.nesting;
    st.pendingBlock = "control";
    return;
  }
  if (kw === "case") {
    st.cyclomatic += 1;
    return;
  }
  if (kw === "catch") {
    st.cyclomatic += 1;
    st.cognitive += 1 + st.nesting;
    st.pendingBlock = "control";
    return;
  }
  if (kw === "try" || kw === "finally") {
    st.pendingBlock = "control";
    return;
  }
  if (kw === "function") {
    st.pendingBlock = "nestedFn";
  }
}

function handleElse(st: BodyState): void {
  const next = st.tokens[st.idx + 1];
  if (next?.kind === "ident" && next.value === "if") {
    st.cyclomatic += 1;
    st.cognitive += 1;
    st.pendingBlock = "hybrid";
    st.idx += 1;
    return;
  }
  st.cognitive += 1;
  st.pendingBlock = "hybrid";
}

function pushBrace(st: BodyState): void {
  const kind = st.pendingBlock ?? "plain";
  st.pendingBlock = null;
  st.lastLogical = null;
  st.braceStack.push(kind);
  if (kind === "control" || kind === "nestedFn") {
    st.nesting += 1;
    if (st.nesting > st.maxNesting) {
      st.maxNesting = st.nesting;
    }
  }
}

function popBrace(st: BodyState): void {
  st.lastLogical = null;
  const popped = st.braceStack.pop();
  if ((popped === "control" || popped === "nestedFn") && st.nesting > 0) {
    st.nesting -= 1;
  }
}

function recordLogicalOp(st: BodyState, op: string): void {
  st.cyclomatic += 1;
  if (st.lastLogical !== op) {
    st.cognitive += 1;
    st.lastLogical = op;
  }
}

function isTernaryQuestion(tokens: readonly Token[], idx: number): boolean {
  const next = tokens[idx + 1];
  if (next === undefined) return false;
  if (next.kind === "punct" && NON_TERNARY_NEXT.has(next.value)) return false;
  const prev = tokens[idx - 1];
  if (prev?.kind === "punct" && prev.value === ":") return false;
  return true;
}

function countLinesInRange(codeLines: ReadonlySet<number>, startLine: number, endLine: number): number {
  let count = 0;
  for (let line = startLine; line <= endLine; line += 1) {
    if (codeLines.has(line)) count += 1;
  }
  return count;
}
