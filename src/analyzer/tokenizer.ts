/**
 * Zero-dependency, single-pass TypeScript/JavaScript tokenizer.
 *
 * O(n) character scanner (ReDoS-free) that strips comments and string/template
 * literals while preserving 1-based line numbers, code-line coverage, and
 * comment positions for structural and complexity analysis.
 *
 * @packageDocumentation
 */

const CHAR_UPPER_A = 65;
const CHAR_UPPER_Z = 90;
const CHAR_LOWER_A = 97;
const CHAR_LOWER_Z = 122;
const CHAR_DIGIT_0 = 48;
const CHAR_DIGIT_9 = 57;

/** Token category produced by tokenizeTs. */
export type TokenKind = "ident" | "string" | "number" | "punct" | "regex";

/** Single lexical token with 1-based line and byte offsets. */
export interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

/** Comment span recorded for detecting intent-annotated catch blocks. */
export interface CommentSpan {
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

/** Full result of tokenizing a TypeScript/JavaScript source file. */
export interface TokenizeResult {
  readonly tokens: readonly Token[];
  readonly comments: readonly CommentSpan[];
  readonly codeLines: ReadonlySet<number>;
}

interface LexState {
  readonly src: string;
  pos: number;
  line: number;
  readonly tokens: Token[];
  readonly comments: CommentSpan[];
  readonly codeLines: Set<number>;
  readonly templateBraceDepths: number[];
  braceDepth: number;
}

const MULTI_CHAR_PUNCT = new Set(["=>", "&&", "||", "??", "?.", "==", "!=", "<=", ">=", "++", "--"]);
const THREE_CHAR_PUNCT = new Set(["===", "!==", "..."]);
const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "case",
  "throw",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "new",
  "await",
  "yield",
]);
const REGEX_PREV_PUNCT = new Set(["(", "[", "{", ",", ";", ":", "=", "!", "?", "&&", "||", "??", "=>"]);

/** Tokenize TypeScript/JavaScript source text safely in O(n) time. */
export function tokenizeTs(source: string): TokenizeResult {
  const st: LexState = {
    src: source,
    pos: 0,
    line: 1,
    tokens: [],
    comments: [],
    codeLines: new Set<number>(),
    templateBraceDepths: [],
    braceDepth: 0,
  };

  while (st.pos < st.src.length) {
    stepLex(st);
  }
  return { tokens: st.tokens, comments: st.comments, codeLines: st.codeLines };
}

const WS_CHARS = new Set([" ", "\t", "\r"]);
const QUOTE_CHARS = new Set(["'", '"']);

function stepLex(st: LexState): void {
  const ch = st.src[st.pos] ?? "";
  if (WS_CHARS.has(ch)) {
    st.pos += 1;
    return;
  }
  if (ch === "\n") {
    st.line += 1;
    st.pos += 1;
    return;
  }
  if (ch === "/" && scanSlash(st)) return;
  scanNonWhitespace(st, ch);
}

function scanNonWhitespace(st: LexState, ch: string): void {
  if (QUOTE_CHARS.has(ch)) {
    scanQuotedString(st, ch);
    return;
  }
  if (ch === "`") {
    scanTemplateSegment(st, true);
    return;
  }
  if (isIdentStart(ch)) {
    scanIdent(st);
    return;
  }
  if (isDigit(ch)) {
    scanNumber(st);
    return;
  }
  scanPunct(st);
}

function scanSlash(st: LexState): boolean {
  const next = st.src[st.pos + 1] ?? "";
  if (next === "/") {
    scanLineComment(st);
    return true;
  }
  if (next === "*") {
    scanBlockComment(st);
    return true;
  }
  if (canStartRegex(st.tokens[st.tokens.length - 1])) {
    scanRegexLiteral(st);
    return true;
  }
  return false;
}

function scanLineComment(st: LexState): void {
  const start = st.pos;
  const line = st.line;
  st.pos += 2;
  while (st.pos < st.src.length && st.src[st.pos] !== "\n") {
    st.pos += 1;
  }
  st.comments.push({ line, start, end: st.pos });
}

function scanBlockComment(st: LexState): void {
  const start = st.pos;
  const line = st.line;
  st.pos += 2;
  while (st.pos < st.src.length) {
    const ch = st.src[st.pos];
    if (ch === "*" && st.src[st.pos + 1] === "/") {
      st.pos += 2;
      break;
    }
    if (ch === "\n") st.line += 1;
    st.pos += 1;
  }
  st.comments.push({ line, start, end: st.pos });
}

function scanQuotedString(st: LexState, quote: string): void {
  const start = st.pos;
  const line = st.line;
  st.pos += 1;
  while (st.pos < st.src.length) {
    const ch = st.src[st.pos];
    if (ch === "\\") {
      st.pos += 2;
      continue;
    }
    if (ch === "\n") {
      st.line += 1;
      st.pos += 1;
      break;
    }
    st.pos += 1;
    if (ch === quote) break;
  }
  emitToken(st, { kind: "string", value: st.src.slice(start, st.pos), line, start });
}

function scanTemplateSegment(st: LexState, opening: boolean): void {
  const start = st.pos;
  const line = st.line;
  st.pos += 1;
  while (st.pos < st.src.length) {
    const done = stepTemplateChar(st, start, line, opening);
    if (done) return;
  }
  emitToken(st, { kind: "string", value: st.src.slice(start, st.pos), line, start });
}

function stepTemplateChar(st: LexState, start: number, line: number, opening: boolean): boolean {
  const ch = st.src[st.pos];
  if (ch === "\\") {
    st.pos += 2;
    return false;
  }
  if (ch === "$" && st.src[st.pos + 1] === "{") {
    emitToken(st, { kind: "string", value: st.src.slice(start, st.pos), line, start });
    st.pos += 2;
    st.braceDepth += 1;
    st.templateBraceDepths.push(st.braceDepth);
    return true;
  }
  if (ch === "\n") st.line += 1;
  st.pos += 1;
  if (ch !== "`") return false;
  if (opening || st.pos > start) {
    emitToken(st, { kind: "string", value: st.src.slice(start, st.pos), line, start });
  }
  return true;
}

function scanRegexLiteral(st: LexState): void {
  const start = st.pos;
  const line = st.line;
  st.pos += 1;
  scanRegexBody(st);
  while (st.pos < st.src.length && isIdentContinue(st.src[st.pos] ?? "")) {
    st.pos += 1;
  }
  emitToken(st, { kind: "regex", value: st.src.slice(start, st.pos), line, start });
}

function scanRegexBody(st: LexState): void {
  const state = { inClass: false };
  while (st.pos < st.src.length) {
    if (stepRegexChar(st, state)) return;
  }
}

function stepRegexChar(st: LexState, state: { inClass: boolean }): boolean {
  const ch = st.src[st.pos];
  if (ch === "\\") {
    st.pos += 2;
    return false;
  }
  if (ch === "\n") return true;
  if (ch === "[") state.inClass = true;
  else if (ch === "]") state.inClass = false;
  st.pos += 1;
  return ch === "/" && !state.inClass;
}

function scanIdent(st: LexState): void {
  const start = st.pos;
  const line = st.line;
  while (st.pos < st.src.length && isIdentContinue(st.src[st.pos] ?? "")) {
    st.pos += 1;
  }
  emitToken(st, { kind: "ident", value: st.src.slice(start, st.pos), line, start });
}

function scanNumber(st: LexState): void {
  const start = st.pos;
  const line = st.line;
  while (st.pos < st.src.length && isNumberChar(st.src[st.pos] ?? "")) {
    st.pos += 1;
  }
  emitToken(st, { kind: "number", value: st.src.slice(start, st.pos), line, start });
}

function scanPunct(st: LexState): void {
  const start = st.pos;
  const line = st.line;
  const ch = st.src[st.pos] ?? "";
  if (ch === "}") {
    const top = st.templateBraceDepths[st.templateBraceDepths.length - 1];
    if (top !== undefined && top === st.braceDepth) {
      st.templateBraceDepths.pop();
      st.braceDepth -= 1;
      scanTemplateSegment(st, false);
      return;
    }
    st.braceDepth = Math.max(0, st.braceDepth - 1);
  } else if (ch === "{") {
    st.braceDepth += 1;
  }
  const value = readPunctValue(st.src, st.pos);
  st.pos += value.length;
  emitToken(st, { kind: "punct", value, line, start });
}

function readPunctValue(src: string, pos: number): string {
  const three = src.slice(pos, pos + 3);
  if (THREE_CHAR_PUNCT.has(three)) return three;
  const two = src.slice(pos, pos + 2);
  if (MULTI_CHAR_PUNCT.has(two)) return two;
  return src[pos] ?? "";
}

function emitToken(
  st: LexState,
  info: { readonly kind: TokenKind; readonly value: string; readonly line: number; readonly start: number },
): void {
  st.tokens.push({ ...info, end: st.pos });
  st.codeLines.add(info.line);
}

function canStartRegex(prev: Token | undefined): boolean {
  if (prev === undefined) return true;
  if (prev.kind === "ident") return REGEX_PREV_KEYWORDS.has(prev.value);
  return prev.kind === "punct" && REGEX_PREV_PUNCT.has(prev.value);
}

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= CHAR_UPPER_A && code <= CHAR_UPPER_Z) ||
    (code >= CHAR_LOWER_A && code <= CHAR_LOWER_Z) ||
    ch === "_" ||
    ch === "$"
  );
}

function isIdentContinue(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= CHAR_DIGIT_0 && code <= CHAR_DIGIT_9;
}

function isNumberChar(ch: string): boolean {
  return isDigit(ch) || isIdentStart(ch) || ch === ".";
}
