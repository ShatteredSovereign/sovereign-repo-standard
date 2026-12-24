/**
 * Source and test sabotage pattern scanner.
 *
 * Flags skipped tests (.skip), @ts-ignore/@ts-nocheck suppressions, unjustified
 * eslint-disable comments, high-entropy obfuscated literals, and unexpected
 * eval() / new Function() / child_process usage using token and comment spans.
 *
 * @packageDocumentation
 */

import type { SecurityFinding } from "../types.js";
import { tokenizeTs } from "./tokenizer.js";
import type { CommentSpan, Token } from "./tokenizer.js";

/** Options for scanning a source or test file for sabotage patterns. */
export interface SabotageScanOptions {
  readonly allowChildProcess: boolean;
  readonly maxEntropyBlobChars: number;
  readonly isTestFile: boolean;
}

interface SabotageFindingInput {
  readonly file: string;
  readonly line: number;
  readonly ruleId: string;
  readonly severity: "error" | "warn";
  readonly signal: string;
  readonly excerpt: string;
}

const BASE64_BLOB_RE = /^[A-Za-z0-9+/=_-]+$/;
const HEX_BLOB_RE = /^[0-9a-fA-F]+$/;
const TS_SUPPRESS_RE = /^(?:\/\/|\/\*)\s*@ts-(?:ignore|nocheck)\b/;
const ESLINT_DISABLE_RE = /^(?:\/\/|\/\*)\s*eslint-disable(?:-next-line|-line)?\b/;
const SKIP_RECEIVERS = new Set(["test", "it", "describe"]);
const CHILD_PROCESS_MODS = new Set(["child_process", "node:child_process"]);

/** Scan a single src/ or test/ file for sabotage and troll patterns. */
export function scanSourceSabotage(
  file: string,
  content: string,
  options: SabotageScanOptions,
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const lex = tokenizeTs(content);
  scanCommentSabotage(file, content, lex.comments, findings);
  if (options.isTestFile) {
    scanSkippedTestTokens(file, lex.tokens, findings);
  } else {
    scanTokenSabotage(file, lex.tokens, options, findings);
  }
  return findings;
}

function scanCommentSabotage(
  file: string,
  content: string,
  comments: readonly CommentSpan[],
  findings: SecurityFinding[],
): void {
  for (const span of comments) {
    const text = content.slice(span.start, span.end);
    if (TS_SUPPRESS_RE.test(text)) {
      findings.push(makeSabotage({ file, line: span.line, ruleId: "sabotage.ts-suppress", severity: "error", signal: "@ts-ignore/@ts-nocheck directive", excerpt: text }));
    }
    if (ESLINT_DISABLE_RE.test(text) && !/--\s+\S+/.test(text)) {
      findings.push(makeSabotage({ file, line: span.line, ruleId: "sabotage.eslint-disable", severity: "warn", signal: "unjustified eslint-disable", excerpt: text }));
    }
  }
}

function scanSkippedTestTokens(
  file: string,
  tokens: readonly Token[],
  findings: SecurityFinding[],
): void {
  for (let i = 0; i + 3 < tokens.length; i += 1) {
    if (isSkippedTestCall(tokens, i)) {
      const tok = tokens[i];
      const name = tok?.value ?? "test";
      findings.push(makeSabotage({ file, line: tok?.line ?? 1, ruleId: "sabotage.skipped-test", severity: "error", signal: "skipped test (.skip)", excerpt: name + ".skip(...)" }));
    }
  }
}

function isSkippedTestCall(tokens: readonly Token[], idx: number): boolean {
  const t0 = tokens[idx];
  const t1 = tokens[idx + 1];
  const t2 = tokens[idx + 2];
  const t3 = tokens[idx + 3];
  if (t0?.kind !== "ident" || !SKIP_RECEIVERS.has(t0.value)) return false;
  if (t1?.kind !== "punct" || t1.value !== ".") return false;
  return t2?.kind === "ident" && t2.value === "skip" && isOpenParen(t3);
}

function scanTokenSabotage(
  file: string,
  tokens: readonly Token[],
  options: SabotageScanOptions,
  findings: SecurityFinding[],
): void {
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === undefined) break;
    checkTokenDynamicExec(file, tokens, i, findings);
    if (tok.kind === "string") {
      if (!options.allowChildProcess) checkChildProcessLiteral(file, tokens, i, findings);
      checkHighEntropyLiteral(file, tok, options.maxEntropyBlobChars, findings);
    }
  }
}

function checkTokenDynamicExec(
  file: string,
  tokens: readonly Token[],
  idx: number,
  findings: SecurityFinding[],
): void {
  const tok = tokens[idx];
  if (tok?.kind !== "ident") return;
  const hit = matchDynamicExecAt(tokens, idx);
  if (hit !== null) {
    findings.push(makeSabotage({ file, line: tok.line, ruleId: "sabotage.dynamic-eval", severity: "error", signal: hit.signal, excerpt: hit.excerpt }));
  }
}

function matchDynamicExecAt(
  tokens: readonly Token[],
  idx: number,
): { readonly signal: string; readonly excerpt: string } | null {
  const tok = tokens[idx];
  const next = tokens[idx + 1];
  if (tok?.value === "eval" && isOpenParen(next)) {
    return { signal: "eval() call", excerpt: "eval(...)" };
  }
  if (tok?.value === "new" && next?.kind === "ident" && next.value === "Function" && isOpenParen(tokens[idx + 2])) {
    return { signal: "new Function() call", excerpt: "new Function(...)" };
  }
  return null;
}

function isOpenParen(tok: Token | undefined): boolean {
  return tok?.kind === "punct" && tok.value === "(";
}

function checkChildProcessLiteral(
  file: string,
  tokens: readonly Token[],
  idx: number,
  findings: SecurityFinding[],
): void {
  const tok = tokens[idx];
  if (tok?.kind !== "string") return;
  const raw = tok.value.slice(1, -1);
  if (!CHILD_PROCESS_MODS.has(raw)) return;
  const prev = tokens[idx - 1];
  const isImport = prev?.kind === "ident" && (prev.value === "from" || prev.value === "import");
  const isRequire = prev?.kind === "punct" && prev.value === "(";
  if (isImport || isRequire) {
    findings.push(makeSabotage({ file, line: tok.line, ruleId: "sabotage.child-process", severity: "error", signal: "unexpected child_process import", excerpt: tok.value }));
  }
}

function checkHighEntropyLiteral(
  file: string,
  tok: Token,
  maxChars: number,
  findings: SecurityFinding[],
): void {
  const raw = tok.value.slice(1, -1);
  if (raw.length <= maxChars) return;
  const isHex = HEX_BLOB_RE.test(raw);
  const isB64 = !isHex && BASE64_BLOB_RE.test(raw);
  if (!isHex && !isB64) return;
  const entropy = shannonEntropy(raw);
  const limit = isHex ? 3.5 : 4.4;
  if (entropy >= limit) {
    findings.push(
      makeSabotage({
        file,
        line: tok.line,
        ruleId: "sabotage.high-entropy-blob",
        severity: "error",
        signal: "high-entropy " + (isHex ? "hex" : "base64") + " literal (" + String(raw.length) + " chars, H=" + entropy.toFixed(2) + ")",
        excerpt: raw.slice(0, 64),
      }),
    );
  }
}

function shannonEntropy(text: string): number {
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function makeSabotage(input: SabotageFindingInput): SecurityFinding {
  return {
    category: "sabotage",
    ruleId: input.ruleId,
    severity: input.severity,
    file: input.file,
    line: input.line,
    offset: 0,
    signal: input.signal,
    excerpt: input.excerpt.trim().slice(0, 100),
  };
}
