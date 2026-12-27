/**
 * Aggregate and optional per-file TypeScript error ratchet evaluation.
 *
 * Aggregate mode compares total error counts. Per-file mode is a zero-hide
 * ratchet: a drop in one file cannot conceal a rise in another.
 *
 * @packageDocumentation
 */

import { toPosixRelPath } from "./sourceRoots.js";
import type { TsErrorSnapshot, TsErrorsByFile } from "./tsErrorScan.js";
import type { CheckResult, RatchetBaseline } from "./types.js";

/** Per-file TypeScript error regression against a recorded baseline. */
export interface TsFileRegression {
  readonly file: string;
  readonly baseline: number;
  readonly current: number;
}

const CHECK_ID = "ratchet.ts-errors";

/** Evaluate TypeScript error counts against an optional ratchet baseline. */
export function evaluateTsErrorRatchet(
  baseline: RatchetBaseline,
  current: TsErrorSnapshot,
): CheckResult {
  if (!baselineHasTsErrors(baseline)) {
    return skipResult("No TypeScript error baseline recorded (run ratchet init to lock counts).");
  }
  if (!current.available) {
    return failResult(
      current.error ?? "Could not measure TypeScript errors for ratchet comparison.",
      "Install the optional typescript peer dependency and re-run the audit.",
    );
  }
  if (isPerFileBaseline(baseline)) return evaluatePerFile(baseline, current);
  return evaluateAggregate(baseline, current);
}

/** Normalize a per-file error map to POSIX relative paths with non-negative counts. */
export function normalizeTsErrorsByFile(raw: unknown): TsErrorsByFile | null {
  if (!isRecord(raw)) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!isNonNegativeInt(value)) return null;
    const posix = toPosixRelPath(key);
    if (posix.length === 0) return null;
    out[posix] = Math.max(out[posix] ?? 0, value);
  }
  return out;
}

/** Collect per-file regressions, treating missing baseline files as count 0. */
export function collectPerFileRegressions(
  baseline: TsErrorsByFile,
  current: TsErrorsByFile,
): TsFileRegression[] {
  const files = new Set([...Object.keys(baseline), ...Object.keys(current)]);
  const regressions: TsFileRegression[] = [];
  for (const file of [...files].sort()) {
    const baseCount = baseline[file] ?? 0;
    const currCount = current[file] ?? 0;
    if (currCount > baseCount) regressions.push({ file, baseline: baseCount, current: currCount });
  }
  return regressions;
}

function evaluateAggregate(baseline: RatchetBaseline, current: TsErrorSnapshot): CheckResult {
  const baseCount = baseline.tsErrorCount ?? 0;
  if (current.total > baseCount) {
    return failResult(
      `Aggregate TypeScript error ratchet failed: baseline ${String(baseCount)} -> current ${String(current.total)}.`,
      "Fix new TypeScript errors or tighten the baseline only after the total count drops.",
    );
  }
  return passResult(
    `Aggregate TypeScript error count held or improved (${String(baseCount)} -> ${String(current.total)}).`,
  );
}

function evaluatePerFile(baseline: RatchetBaseline, current: TsErrorSnapshot): CheckResult {
  const baseMap = baseline.tsErrorsByFile ?? {};
  const regressions = collectPerFileRegressions(baseMap, current.byFile);
  if (regressions.length === 0) {
    return passResult("Per-file TypeScript error counts held or improved against baseline.");
  }
  const detail = regressions
    .map((r) => `${r.file} baseline ${String(r.baseline)} -> current ${String(r.current)}`)
    .join("; ");
  return failResult(
    `Per-file TypeScript error ratchet failed: ${detail}.`,
    "Fix the named file(s) so each TypeScript error count stays equal or decreases.",
    regressions[0]?.file,
  );
}

function baselineHasTsErrors(baseline: RatchetBaseline): boolean {
  return baseline.tsErrorCount !== undefined || baseline.tsErrorsByFile !== undefined;
}

function isPerFileBaseline(baseline: RatchetBaseline): boolean {
  return baseline.tsErrorMode === "per-file" || baseline.tsErrorsByFile !== undefined;
}

function skipResult(message: string): CheckResult {
  return { id: CHECK_ID, category: "ratchet", status: "skip", severity: "info", message };
}

function passResult(message: string): CheckResult {
  return {
    id: CHECK_ID,
    category: "ratchet",
    status: "pass",
    severity: "info",
    path: ".sovereign-ratchet.json",
    message,
  };
}

function failResult(message: string, remediation: string, filePath?: string): CheckResult {
  return {
    id: CHECK_ID,
    category: "ratchet",
    status: "fail",
    severity: "error",
    path: filePath ?? ".sovereign-ratchet.json",
    message,
    remediation,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
