/**
 * Bounded-resource and test-honesty scanners (v0.4.0).
 *
 * resilience.bounded-resources, testing.honesty.
 *
 * @packageDocumentation
 */

import type { Token } from "../analyzer/tokenizer.js";
import { matchDelimiter } from "./model.js";
import type { QualityHit, RepoModel, SourceUnit } from "./model.js";

const TIMED_CALLS = new Set(["spawn", "spawnSync", "execFile", "execFileSync"]);

interface CallSite {
  readonly name: string;
  readonly open: number;
  readonly line: number;
  readonly member: boolean;
}

function callSites(tokens: readonly Token[]): CallSite[] {
  const out: CallSite[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok?.kind !== "ident" || tokens[i + 1]?.value !== "(") continue;
    const prev = tokens[i - 1]?.value;
    if (prev === "function") continue;
    out.push({ name: tok.value, open: i + 1, line: tok.line, member: prev === "." || prev === "?." });
  }
  return out;
}

function argsText(tokens: readonly Token[], open: number): Token[] {
  return tokens.slice(open + 1, matchDelimiter(tokens, open) - 1);
}

function hasOption(args: readonly Token[], names: readonly string[]): boolean {
  return args.some((a, i) => a.kind === "ident" && names.includes(a.value) && [":", ",", "}"].includes(args[i + 1]?.value ?? "}"));
}

const OPEN_ARGS = new Set(["(", "[", "{"]);
const CLOSE_ARGS = new Set([")", "]", "}"]);

function depthDelta(value: string): number {
  if (OPEN_ARGS.has(value)) return 1;
  return CLOSE_ARGS.has(value) ? -1 : 0;
}

function splitTopLevelArgs(args: readonly Token[]): Token[][] {
  const out: Token[][] = [[]];
  let depth = 0;
  for (const a of args) {
    depth += depthDelta(a.value);
    if (a.value === "," && depth === 0) out.push([]);
    else if (a.value !== "," || depth !== 0) out[out.length - 1]?.push(a);
  }
  return out;
}

const CALLER_PATH_RE = /^(?:argv|inputPath|userPath|filePath|targetPath)$/;

function isPromiseAll(tokens: readonly Token[], call: CallSite): boolean {
  return call.name === "all" && call.member && tokens[call.open - 2]?.value === "Promise";
}

function promiseAllDetail(tokens: readonly Token[], call: CallSite, args: readonly Token[], maxItems: number): string | null {
  if (!isPromiseAll(tokens, call) || args[0]?.value !== "[") return null;
  const items = splitTopLevelArgs(argsText(tokens, call.open + 1)).filter((g) => g.length > 0).length;
  return items > maxItems ? "Promise.all() over a very large literal list" : null;
}

function isUntimedFetch(call: CallSite, args: readonly Token[]): boolean {
  return call.name === "fetch" && !call.member && !hasOption(args, ["signal"]);
}

function isUnboundedRead(call: CallSite, args: readonly Token[]): boolean {
  return call.name === "readFileSync" && args.some((x) => x.kind === "ident" && CALLER_PATH_RE.test(x.value));
}

function callDetail(tokens: readonly Token[], call: CallSite, maxPromiseAllItems: number): string | null {
  const args = argsText(tokens, call.open);
  if (isUntimedFetch(call, args)) return "fetch() without AbortSignal timeout";
  if (TIMED_CALLS.has(call.name) && !hasOption(args, ["timeout", "signal"])) {
    return call.name + "() without timeout/signal option";
  }
  if (isUnboundedRead(call, args)) return "readFileSync() on caller-supplied path without a size bound";
  return promiseAllDetail(tokens, call, args, maxPromiseAllItems);
}

function findUnboundedCalls(unit: SourceUnit, maxPromiseAllItems: number): QualityHit[] {
  const hits: QualityHit[] = [];
  for (const call of callSites(unit.tokens)) {
    const detail = callDetail(unit.tokens, call, maxPromiseAllItems);
    if (detail !== null) hits.push({ file: unit.file, line: call.line, detail });
  }
  return hits;
}

/** Find unbounded external calls and reads in src/ modules. */
export function findUnboundedResources(model: RepoModel, maxPromiseAllItems: number): QualityHit[] {
  return model.src.flatMap((u) => findUnboundedCalls(u, maxPromiseAllItems));
}

const SKIP_ONLY = new Set(["skip", "only", "todo", "skipIf", "runIf"]);
const TEST_FNS = new Set(["it", "test", "describe", "suite", "bench"]);
const SUITE_FNS = new Set(["describe", "suite"]);
const WEAK_MATCHERS = new Set(["toBeDefined", "toBeTruthy", "toBeFalsy"]);

interface TestBlock {
  readonly line: number;
  readonly body: readonly Token[];
}

function callOpenIndex(tokens: readonly Token[], i: number): number {
  let open = i + 1;
  if (tokens[open]?.value === "." && SKIP_ONLY.has(tokens[open + 1]?.value ?? "")) open += 2;
  if (tokens[open]?.value === "." && tokens[open + 1]?.value === "each") {
    return tokens[open + 2]?.value === "(" ? matchDelimiter(tokens, open + 2) : -1;
  }
  return open;
}

function isTestCall(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  if (tok?.kind !== "ident" || tokens[i - 1]?.value === ".") return false;
  return TEST_FNS.has(tok.value) && !SUITE_FNS.has(tok.value);
}

function testBlockAt(tokens: readonly Token[], i: number): TestBlock | null {
  const open = callOpenIndex(tokens, i);
  if (open < 0 || tokens[open]?.value !== "(") return null;
  const inner = tokens.slice(open + 1, matchDelimiter(tokens, open) - 1);
  const arrow = inner.findIndex((x) => x.value === "=>");
  return arrow < 0 ? null : { line: tokens[i]?.line ?? 1, body: inner.slice(arrow + 1) };
}

function testBlocks(tokens: readonly Token[]): TestBlock[] {
  const blocks: TestBlock[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const block = isTestCall(tokens, i) ? testBlockAt(tokens, i) : null;
    if (block !== null) blocks.push(block);
  }
  return blocks;
}

function isMatcher(body: readonly Token[], i: number): boolean {
  const b = body[i];
  return b?.kind === "ident" && body[i - 1]?.value === "." && b.value.startsWith("to");
}

function weakOnly(body: readonly Token[]): boolean {
  const asserts = body.filter((b) => b.kind === "ident" && (b.value === "expect" || b.value === "assert"));
  if (asserts.length === 0) return body.length > 0;
  const matchers = body.filter((_, i) => isMatcher(body, i));
  if (matchers.length === 0) return asserts.every((b) => b.value === "expect") && !body.some((b) => b.kind === "ident" && b.value === "assert");
  return matchers.every((m) => WEAK_MATCHERS.has(m.value));
}

function skipOnlyHit(tokens: readonly Token[], i: number): string | null {
  const tok = tokens[i];
  if (tok?.kind !== "ident" || (tok.value !== "skip" && tok.value !== "only")) return null;
  if (tokens[i - 1]?.value !== "." || !TEST_FNS.has(tokens[i - 2]?.value ?? "")) return null;
  return "." + tok.value + " left in test";
}

function sleepHit(tokens: readonly Token[], i: number): string | null {
  const tok = tokens[i];
  if (tok?.kind !== "ident" || tok.value !== "setTimeout" || tokens[i - 1]?.value === ".") return null;
  if (tokens[i + 1]?.value !== "(") return null;
  const delay = splitTopLevelArgs(argsText(tokens, i + 1))[1]?.[0];
  if (delay?.kind !== "number") return null;
  return Number(delay.value.replace(/_/g, "")) > 0 ? "wall-clock setTimeout sleep" : null;
}

function scanTestTokens(unit: SourceUnit): QualityHit[] {
  const hits: QualityHit[] = [];
  for (let i = 0; i < unit.tokens.length; i += 1) {
    const detail = skipOnlyHit(unit.tokens, i) ?? sleepHit(unit.tokens, i);
    if (detail !== null) hits.push({ file: unit.file, line: unit.tokens[i]?.line ?? 1, detail });
  }
  return hits;
}

/** Find skipped/focused tests, assertion-free or weak-only tests, and wall-clock sleeps. */
export function findTestHonestyIssues(model: RepoModel): QualityHit[] {
  const hits: QualityHit[] = [];
  for (const unit of model.tests) {
    hits.push(...scanTestTokens(unit));
    for (const block of testBlocks(unit.tokens)) {
      if (weakOnly(block.body)) {
        hits.push({ file: unit.file, line: block.line, detail: "test has no assertion or only weak existence assertions" });
      }
    }
  }
  return hits;
}
