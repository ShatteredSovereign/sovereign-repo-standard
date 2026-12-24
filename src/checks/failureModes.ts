/**
 * Deterministic institutional failure-mode checks:
 * - architecture.fail-open-fallback (FM-001 / FM-005)
 * - verification.git-scope-hygiene (FM-002)
 * - verification.fault-injection-tests (FM-004)
 *
 * @packageDocumentation
 */

import { findFailOpenCatches } from "../analyzer/failOpenScan.js";
import type { FailureModeHit } from "../analyzer/failOpenScan.js";
import { findUnsafeGitLsFiles } from "../analyzer/gitScopeScan.js";
import { tokenizeTs } from "../analyzer/tokenizer.js";
import { readRepoFileBounded } from "../fsSafe.js";
import type { CheckCategory, CheckResult } from "../types.js";
import type { CheckContext } from "./docs.js";

const SRC_CODE_RE = /^src\/.*\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const DTS_RE = /\.d\.[cm]?ts$/;
const TEST_FILE_RE = /(?:^(?:test|tests|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$)/;
const MAX_FAULT_TEST_FILES = 60;
const MAX_TEST_SCAN_BYTES = 131_072;
const MAX_DISPLAY_HITS = 5;

const FAULT_ASSERTION_RE =
  /\b(?:toThrow|rejects|assert\.throws|assert\.rejects|toBe\(false\)|passed\s*,\s*false|passed\s*===\s*false|ok\s*===\s*false|status\s*===\s*["']fail["']|exitCode\b[^\n;]*[12]|status\b[^\n;]*[12])/;

const FAULT_FIXTURE_RE =
  /\b(?:malformed|corrupt|invalid|unreadable|oversized|too-large|chmod|ENOENT|EACCES|EPERM|ENOBUFS|ETIMEDOUT|truncated|symlink|nonexistent|missing[-_ ]?file|bad[-_ ]?json)\b/i;

interface FileHit {
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

interface ParsedSourceUnit {
  readonly file: string;
  readonly source: string;
  readonly lex: ReturnType<typeof tokenizeTs>;
}

interface SourceScannerSpec {
  readonly id: string;
  readonly category: CheckCategory;
  readonly passMessage: string;
  readonly failLabel: string;
  readonly remediation: string;
  readonly scan: (u: ParsedSourceUnit) => readonly FailureModeHit[];
}

const FAIL_OPEN_SPEC: SourceScannerSpec = {
  id: "architecture.fail-open-fallback",
  category: "architecture",
  passMessage: "No unannotated silent fail-open catch fallbacks detected in src/.",
  failLabel: "silent fail-open catch fallback(s)",
  remediation:
    "Propagate errors, record explicit failure accounting, handle specific error codes while rethrowing others, or document why failing open is safe with // intentional-fallback: or // fail-open-ok: (see docs/FAILURE_MODES.md FM-001/FM-005).",
  scan: (u) => findFailOpenCatches(u.source, u.lex.tokens, u.lex.comments),
};

const GIT_SCOPE_SPEC: SourceScannerSpec = {
  id: "verification.git-scope-hygiene",
  category: "verification",
  passMessage: "No unsafe bare git ls-files invocations detected in src/.",
  failLabel: "bare git ls-files invocation(s) missing untracked-file flags",
  remediation:
    'Include "--others" and "--exclude-standard" (e.g. git ls-files --cached --others --exclude-standard -z), scope explicitly with "--staged", or annotate tracked-only intent with // tracked-only: (see docs/FAILURE_MODES.md FM-002).',
  scan: (u) => findUnsafeGitLsFiles(u.source, u.lex.tokens, u.lex.comments),
};

/** Run the deterministic institutional failure-mode checks across source and test files. */
export function runFailureModeChecks(ctx: CheckContext): CheckResult[] {
  const units = loadSourceUnits(ctx);
  return [
    runSourceScannerCheck(units, FAIL_OPEN_SPEC),
    runSourceScannerCheck(units, GIT_SCOPE_SPEC),
    checkFaultInjectionTests(ctx),
  ];
}

function loadSourceUnits(ctx: CheckContext): ParsedSourceUnit[] {
  const srcFiles = ctx.files
    .filter((f) => SRC_CODE_RE.test(f) && !DTS_RE.test(f) && !TEST_FILE_RE.test(f))
    .sort();
  const units: ParsedSourceUnit[] = [];
  for (const file of srcFiles) {
    const readRes = readRepoFileBounded(ctx.rootDir, file, ctx.maxFileBytes);
    if (!readRes.exists || readRes.content === null) continue;
    units.push({ file, source: readRes.content, lex: tokenizeTs(readRes.content) });
  }
  return units;
}

function runSourceScannerCheck(units: readonly ParsedSourceUnit[], spec: SourceScannerSpec): CheckResult {
  if (units.length === 0) {
    return {
      id: spec.id,
      category: spec.category,
      status: "skip",
      severity: "info",
      message: "No TS/JS source files found under src/.",
    };
  }
  const hits: FileHit[] = [];
  for (const u of units) {
    for (const h of spec.scan(u)) {
      hits.push({ file: u.file, line: h.line, detail: h.detail });
    }
  }
  if (hits.length === 0) {
    return {
      id: spec.id,
      category: spec.category,
      status: "pass",
      severity: "info",
      message: spec.passMessage,
    };
  }
  return {
    id: spec.id,
    category: spec.category,
    status: "fail",
    severity: "error",
    ...(hits[0] !== undefined ? { path: hits[0].file } : {}),
    message: `Found ${String(hits.length)} ${spec.failLabel}: ${formatFileHits(hits)}.`,
    remediation: spec.remediation,
  };
}

function checkFaultInjectionTests(ctx: CheckContext): CheckResult {
  const testFiles = ctx.files.filter((f) => TEST_FILE_RE.test(f)).sort();
  if (testFiles.length === 0) {
    return {
      id: "verification.fault-injection-tests",
      category: "verification",
      status: "skip",
      severity: "info",
      message: "No test files found to evaluate for fault-injection coverage.",
    };
  }
  const coverage = scanFaultTestSignals(ctx, testFiles);
  if (coverage.hasAssertion && coverage.hasFixture) {
    return {
      id: "verification.fault-injection-tests",
      category: "verification",
      status: "pass",
      severity: "info",
      message: "Test suite exercises both failure assertions and negative/fault-injection fixtures.",
    };
  }
  return {
    id: "verification.fault-injection-tests",
    category: "verification",
    status: "fail",
    severity: "error",
    message: formatMissingFaultMessage(coverage.hasAssertion, coverage.hasFixture),
    remediation:
      "Add negative/fault-injection tests asserting errors or non-zero exits on malformed, oversized, unreadable, or missing inputs (see docs/FAILURE_MODES.md FM-004).",
  };
}

function scanFaultTestSignals(
  ctx: CheckContext,
  testFiles: readonly string[],
): { readonly hasAssertion: boolean; readonly hasFixture: boolean } {
  let hasAssertion = false;
  let hasFixture = false;
  const maxBytes = Math.min(ctx.maxFileBytes, MAX_TEST_SCAN_BYTES);
  for (const file of testFiles.slice(0, MAX_FAULT_TEST_FILES)) {
    const readRes = readRepoFileBounded(ctx.rootDir, file, maxBytes);
    if (!readRes.exists || readRes.content === null) continue;
    if (!hasAssertion && FAULT_ASSERTION_RE.test(readRes.content)) hasAssertion = true;
    if (!hasFixture && FAULT_FIXTURE_RE.test(readRes.content)) hasFixture = true;
    if (hasAssertion && hasFixture) break;
  }
  return { hasAssertion, hasFixture };
}

function formatMissingFaultMessage(hasAssertion: boolean, hasFixture: boolean): string {
  if (!hasAssertion && !hasFixture) {
    return "Tests appear to cover happy paths only: missing both error/failure assertions and negative/fault-injection fixtures (FM-004).";
  }
  if (!hasAssertion) {
    return "Tests reference fault conditions but lack error/throw/rejection or non-zero-exit assertions (FM-004).";
  }
  return "Tests assert errors but lack negative/fault-injection fixtures for malformed, oversized, unreadable, or missing inputs (FM-004).";
}

function formatFileHits(hits: readonly FileHit[]): string {
  return hits
    .slice(0, MAX_DISPLAY_HITS)
    .map((h) => `${h.file}:${String(h.line)} (${h.detail})`)
    .join("; ");
}
