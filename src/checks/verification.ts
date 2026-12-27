/**
 * Verification checks: coverage script, per-file coverage floor, red-team tests,
 * reproducible stress/benchmark proof, and live smoke/play-test script.
 *
 * @packageDocumentation
 */

import * as path from "node:path";
import { readRepoFileBounded, repoFileExists } from "../fsSafe.js";
import type { ArchitectureThresholds, CheckResult, ThresholdPair } from "../types.js";
import type { CheckContext } from "./docs.js";
import type { ParsedPackageJson } from "./packageJson.js";

/** Basis-point scale used to round coverage percentages to two decimals. */
const PERCENT_BASIS_POINTS = 10000;

/** Result of running verification checks, including measured min per-file coverage if available. */
export interface VerificationCheckOutput {
  readonly checks: CheckResult[];
  readonly minFileCoveragePct: number | null;
}

const REDTEAM_FILE_RE = /(?:^|\/)(?:red[-_]?team|hostile|adversarial|security|fuzz|malformed)/i;
const REDTEAM_CONTENT_RE = /\b(?:red[- ]?team|hostile|adversarial|malformed|traversal|evasion|bomb|overflow|redos)\b/i;
const BENCHMARK_SCRIPT_RE = /^scripts\/benchmark\.[cm]?[jt]s$/;
const BENCHMARK_EVIDENCE_RE = /\b(?:\d+(?:\.\d+)?\s*ms|files\/sec|ops\/sec|mib|0\s+crash)/i;

/** Run test, coverage, red-team, benchmark proof, and smoke play-test checks. */
export function runVerificationChecks(
  ctx: CheckContext,
  pkg: ParsedPackageJson | null,
  thresholds: ArchitectureThresholds,
): VerificationCheckOutput {
  const cov = checkPerFileCoverage(ctx, thresholds.perFileCoverage);
  const checks: CheckResult[] = [
    checkCoverageScript(pkg),
    cov.check,
    checkRedTeamTests(ctx),
    checkBenchmarkProof(ctx),
    checkSmokePlayTest(pkg),
  ];
  return { checks, minFileCoveragePct: cov.minPct };
}

function checkCoverageScript(pkg: ParsedPackageJson | null): CheckResult {
  const scripts = pkg?.scripts ?? {};
  const hasCov =
    typeof scripts["test:coverage"] === "string" ||
    (typeof scripts["verify"] === "string" && scripts["verify"].includes("coverage"));
  if (hasCov) {
    return {
      id: "verification.coverage-script",
      category: "verification",
      status: "pass",
      severity: "info",
      path: "package.json",
      message: "Coverage script (test:coverage) is configured.",
    };
  }
  return {
    id: "verification.coverage-script",
    category: "verification",
    status: "fail",
    severity: "error",
    path: "package.json",
    message: "package.json is missing a test:coverage script.",
    remediation: 'Add a "test:coverage" script (e.g. "vitest run --coverage") to package.json.',
  };
}

function checkPerFileCoverage(
  ctx: CheckContext,
  floor: ThresholdPair,
): { check: CheckResult; minPct: number | null } {
  const summaryPath = "coverage/coverage-summary.json";
  const finalPath = "coverage/coverage-final.json";
  if (repoFileExists(ctx.rootDir, summaryPath)) {
    return evaluateCoverageSummary(ctx, summaryPath, floor);
  }
  if (repoFileExists(ctx.rootDir, finalPath)) {
    return evaluateCoverageFinal(ctx, finalPath, floor);
  }
  return {
    minPct: null,
    check: {
      id: "verification.per-file-coverage",
      category: "verification",
      status: "skip",
      severity: "info",
      message: "No coverage artifact found (run npm run test:coverage to verify per-file floors).",
    },
  };
}

function evaluateCoverageSummary(
  ctx: CheckContext,
  relPath: string,
  floor: ThresholdPair,
): { check: CheckResult; minPct: number | null } {
  const parsed = readJsonRecord(ctx, relPath);
  if (parsed === null) return invalidCoverageResult(relPath);
  const entries = extractSummaryPercents(parsed, ctx);
  return formatCoverageFloorCheck(entries, relPath, floor);
}

function evaluateCoverageFinal(
  ctx: CheckContext,
  relPath: string,
  floor: ThresholdPair,
): { check: CheckResult; minPct: number | null } {
  const parsed = readJsonRecord(ctx, relPath);
  if (parsed === null) return invalidCoverageResult(relPath);
  const entries = extractFinalPercents(parsed, ctx);
  return formatCoverageFloorCheck(entries, relPath, floor);
}

function extractSummaryPercents(
  parsed: Record<string, unknown>,
  ctx: CheckContext,
): { file: string; pct: number }[] {
  const entries: { file: string; pct: number }[] = [];
  for (const [key, val] of Object.entries(parsed)) {
    if (key === "total" || !isRecord(val) || !isRecord(val.lines)) continue;
    const pct = val.lines.pct;
    if (typeof pct !== "number" || !Number.isFinite(pct)) continue;
    const rel = toRepoSrcPath(key, ctx);
    if (rel !== null) entries.push({ file: rel, pct });
  }
  return entries;
}

function extractFinalPercents(
  parsed: Record<string, unknown>,
  ctx: CheckContext,
): { file: string; pct: number }[] {
  const entries: { file: string; pct: number }[] = [];
  for (const [key, val] of Object.entries(parsed)) {
    if (!isRecord(val) || !isRecord(val.s)) continue;
    const rel = toRepoSrcPath(key, ctx);
    if (rel === null) continue;
    const counts = Object.values(val.s).filter((n): n is number => typeof n === "number");
    if (counts.length === 0) continue;
    const covered = counts.filter((n) => n > 0).length;
    entries.push({ file: rel, pct: Math.round((covered / counts.length) * PERCENT_BASIS_POINTS) / 100 });
  }
  return entries;
}

function formatCoverageFloorCheck(
  entries: readonly { file: string; pct: number }[],
  relPath: string,
  floor: ThresholdPair,
): { check: CheckResult; minPct: number | null } {
  if (entries.length === 0) {
    return {
      minPct: null,
      check: {
        id: "verification.per-file-coverage",
        category: "verification",
        status: "skip",
        severity: "info",
        path: relPath,
        message: "Coverage artifact contains no src/ file entries.",
      },
    };
  }
  const worst = entries.reduce((a, b) => (b.pct < a.pct ? b : a));
  const status = worst.pct < floor.fail ? "fail" : worst.pct < floor.warn ? "warn" : "pass";
  return {
    minPct: worst.pct,
    check: {
      id: "verification.per-file-coverage",
      category: "verification",
      status,
      severity: status === "fail" ? "error" : status === "warn" ? "warn" : "info",
      path: worst.file,
      message: `Lowest src/ file coverage is ${worst.pct.toFixed(1)}% (${worst.file}; warn < ${String(floor.warn)}%, fail < ${String(floor.fail)}%).`,
      ...(status !== "pass"
        ? { remediation: `Add unit and edge-case tests covering ${worst.file}.` }
        : {}),
    },
  };
}

function checkRedTeamTests(ctx: CheckContext): CheckResult {
  const testFiles = ctx.files.filter((f) => /^(?:test|tests|__tests__)\//.test(f) || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f));
  if (testFiles.some((f) => REDTEAM_FILE_RE.test(f))) {
    return {
      id: "verification.redteam-tests",
      category: "verification",
      status: "pass",
      severity: "info",
      message: "Dedicated red-team / hostile-input test file is present.",
    };
  }
  for (const file of testFiles.slice(0, 30)) {
    const readRes = readRepoFileBounded(ctx.rootDir, file, Math.min(ctx.maxFileBytes, 131_072));
    if (readRes.exists && readRes.content !== null && REDTEAM_CONTENT_RE.test(readRes.content)) {
      return {
        id: "verification.redteam-tests",
        category: "verification",
        status: "pass",
        severity: "info",
        path: file,
        message: `Adversarial / hostile-input tests found in ${file}.`,
      };
    }
  }
  return {
    id: "verification.redteam-tests",
    category: "verification",
    status: "fail",
    severity: "error",
    message: "No red-team or hostile-input tests detected under test/.",
    remediation: "Add adversarial/malformed/hostile input tests (e.g. test/redteam.test.ts).",
  };
}

function checkBenchmarkProof(ctx: CheckContext): CheckResult {
  const hasScript = ctx.files.some((f) => BENCHMARK_SCRIPT_RE.test(f));
  const benchDoc = readRepoFileBounded(ctx.rootDir, "docs/BENCHMARK.md", ctx.maxFileBytes);
  const hasEvidence =
    benchDoc.exists && benchDoc.content !== null && BENCHMARK_EVIDENCE_RE.test(benchDoc.content);
  if (hasScript && hasEvidence) {
    return {
      id: "verification.benchmark-proof",
      category: "verification",
      status: "pass",
      severity: "info",
      path: "docs/BENCHMARK.md",
      message: "Reproducible benchmark script and measured docs/BENCHMARK.md evidence are present.",
    };
  }
  return {
    id: "verification.benchmark-proof",
    category: "verification",
    status: "fail",
    severity: "error",
    path: "docs/BENCHMARK.md",
    message: "Missing scripts/benchmark.* or measured timing/throughput evidence in docs/BENCHMARK.md.",
    remediation: "Add scripts/benchmark.mjs and commit its measured output to docs/BENCHMARK.md.",
  };
}

function checkSmokePlayTest(pkg: ParsedPackageJson | null): CheckResult {
  const smoke = pkg?.scripts?.["smoke"];
  if (typeof smoke === "string" && smoke.trim().length > 0) {
    return {
      id: "verification.smoke-playtest",
      category: "verification",
      status: "pass",
      severity: "info",
      path: "package.json",
      message: "Built-artifact smoke / play-test script (scripts.smoke) is configured.",
    };
  }
  return {
    id: "verification.smoke-playtest",
    category: "verification",
    status: "fail",
    severity: "error",
    path: "package.json",
    message: "package.json is missing a smoke / live play-test script.",
    remediation: 'Add a "smoke" script (e.g. "node scripts/smoke.mjs") that tests the built artifact.',
  };
}

function readJsonRecord(ctx: CheckContext, relPath: string): Record<string, unknown> | null {
  const readRes = readRepoFileBounded(ctx.rootDir, relPath, ctx.maxFileBytes);
  if (!readRes.exists || readRes.content === null) return null;
  try {
    const parsed: unknown = JSON.parse(readRes.content);
    return isRecord(parsed) ? parsed : null;
  } catch {
    // Malformed JSON coverage report handled gracefully.
    return null;
  }
}

function invalidCoverageResult(relPath: string): { check: CheckResult; minPct: number | null } {
  return {
    minPct: null,
    check: {
      id: "verification.per-file-coverage",
      category: "verification",
      status: "warn",
      severity: "warn",
      path: relPath,
      message: `Could not parse coverage report at ${relPath}.`,
      remediation: "Re-run npm run test:coverage to regenerate valid JSON coverage output.",
    },
  };
}

function toRepoSrcPath(rawKey: string, ctx: CheckContext): string | null {
  const normalized = rawKey.replace(/\\/g, "/");
  const normRoot = ctx.rootDir.replace(/\\/g, "/").replace(/\/$/, "");
  const rel = normalized.startsWith(normRoot + "/")
    ? normalized.slice(normRoot.length + 1)
    : path.posix.normalize(normalized);
  const roots = ctx.sourceRoots ?? ["src"];
  return roots.some((root) => rel === root || rel.startsWith(`${root}/`)) ? rel : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
