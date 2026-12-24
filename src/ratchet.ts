/**
 * Code-ratchet baseline persistence and regression evaluation (.sovereign-ratchet.json).
 *
 * Prevents architecture, complexity, hygiene, or per-file coverage metrics from
 * regressing past a recorded baseline.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { readRepoFileBounded, repoFileExists } from "./fsSafe.js";
import type {
  ArchitectureSummary,
  CheckResult,
  RatchetBaseline,
  RatchetDelta,
  RatchetEvaluation,
} from "./types.js";

/** Default ratchet baseline filename at repository root. */
export const RATCHET_FILE_NAME = ".sovereign-ratchet.json";

/** Result returned by writeRatchetBaseline. */
export interface RatchetInitResult {
  readonly path: string;
  readonly action: "created" | "overwritten" | "skipped";
  readonly dryRun: boolean;
  readonly baseline: RatchetBaseline;
}

/** Convert an ArchitectureSummary into a serializable RatchetBaseline. */
export function buildRatchetBaseline(summary: ArchitectureSummary): RatchetBaseline {
  return {
    schemaVersion: "1.0.0",
    maxFileLoc: summary.maxFileLoc,
    maxFunctionLoc: summary.maxFunctionLoc,
    maxParams: summary.maxParams,
    maxNestingDepth: summary.maxNestingDepth,
    maxCyclomatic: summary.maxCyclomatic,
    maxCognitive: summary.maxCognitive,
    maxFileCognitive: summary.maxFileCognitive,
    circularImports: summary.circularImports.length,
    swallowedCatches: summary.swallowedCatches,
    explicitAny: summary.explicitAny,
    minFileCoveragePct: summary.minFileCoveragePct,
  };
}

/** Write (or preview) .sovereign-ratchet.json from a measured ArchitectureSummary. */
export function writeRatchetBaseline(
  rootDir: string,
  summary: ArchitectureSummary,
  options: { readonly force?: boolean; readonly dryRun?: boolean } = {},
): RatchetInitResult {
  const resolved = path.resolve(rootDir);
  const absPath = path.join(resolved, RATCHET_FILE_NAME);
  const exists = fs.existsSync(absPath);
  const baseline = buildRatchetBaseline(summary);
  const dryRun = options.dryRun ?? false;
  const force = options.force ?? false;

  if (exists && !force) {
    return { path: RATCHET_FILE_NAME, action: "skipped", dryRun, baseline };
  }
  const action = exists ? "overwritten" : "created";
  if (!dryRun) {
    fs.writeFileSync(absPath, JSON.stringify(baseline, null, 2) + "\n", "utf8");
  }
  return { path: RATCHET_FILE_NAME, action, dryRun, baseline };
}

/** Evaluate current metrics against .sovereign-ratchet.json if present. */
export function evaluateRatchet(
  rootDir: string,
  maxFileBytes: number,
  summary: ArchitectureSummary,
): { readonly check: CheckResult; readonly evaluation?: RatchetEvaluation } {
  if (!repoFileExists(rootDir, RATCHET_FILE_NAME)) {
    return {
      check: {
        id: "ratchet.no-regression",
        category: "ratchet",
        status: "skip",
        severity: "info",
        message: "No .sovereign-ratchet.json baseline present (run ratchet init to lock metrics).",
      },
    };
  }
  const baseline = parseRatchetFile(rootDir, maxFileBytes);
  if (baseline === null) {
    return {
      check: {
        id: "ratchet.no-regression",
        category: "ratchet",
        status: "fail",
        severity: "error",
        path: RATCHET_FILE_NAME,
        message: "Invalid or unreadable .sovereign-ratchet.json baseline.",
        remediation: "Re-generate the baseline with sovereign-repo-standard ratchet init --force.",
      },
    };
  }
  return buildRatchetCheck(baseline, buildRatchetBaseline(summary));
}

function buildRatchetCheck(
  baseline: RatchetBaseline,
  current: RatchetBaseline,
): { readonly check: CheckResult; readonly evaluation: RatchetEvaluation } {
  const deltas = computeDeltas(baseline, current);
  const regressions = deltas.filter((d) => d.regressed);
  const passed = regressions.length === 0;
  const evaluation: RatchetEvaluation = {
    baselinePath: RATCHET_FILE_NAME,
    passed,
    deltas,
  };
  if (passed) {
    return {
      evaluation,
      check: {
        id: "ratchet.no-regression",
        category: "ratchet",
        status: "pass",
        severity: "info",
        path: RATCHET_FILE_NAME,
        message: `All ${String(deltas.length)} ratcheted metrics held or improved against baseline.`,
      },
    };
  }
  const detail = regressions
    .map((r) => `${r.metric}: ${String(r.baseline)} -> ${String(r.current)}`)
    .join(", ");
  return {
    evaluation,
    check: {
      id: "ratchet.no-regression",
      category: "ratchet",
      status: "fail",
      severity: "error",
      path: RATCHET_FILE_NAME,
      message: `Ratchet regression detected (${String(regressions.length)}): ${detail}.`,
      remediation: "Refactor to meet or beat the .sovereign-ratchet.json baseline.",
    },
  };
}

function computeDeltas(base: RatchetBaseline, curr: RatchetBaseline): RatchetDelta[] {
  const upperBoundKeys: readonly (keyof Omit<RatchetBaseline, "schemaVersion" | "minFileCoveragePct">)[] = [
    "maxFileLoc",
    "maxFunctionLoc",
    "maxParams",
    "maxNestingDepth",
    "maxCyclomatic",
    "maxCognitive",
    "maxFileCognitive",
    "circularImports",
    "swallowedCatches",
    "explicitAny",
  ];
  const deltas: RatchetDelta[] = upperBoundKeys.map((key) => ({
    metric: key,
    baseline: base[key],
    current: curr[key],
    regressed: curr[key] > base[key],
  }));
  if (base.minFileCoveragePct !== null && curr.minFileCoveragePct !== null) {
    deltas.push({
      metric: "minFileCoveragePct",
      baseline: base.minFileCoveragePct,
      current: curr.minFileCoveragePct,
      regressed: curr.minFileCoveragePct < base.minFileCoveragePct,
    });
  }
  return deltas;
}

function parseRatchetFile(rootDir: string, maxFileBytes: number): RatchetBaseline | null {
  const readRes = readRepoFileBounded(rootDir, RATCHET_FILE_NAME, maxFileBytes);
  if (!readRes.exists || readRes.content === null) return null;
  try {
    const raw: unknown = JSON.parse(readRes.content);
    if (!isRecord(raw)) return null;
    return validateBaselineRecord(raw);
  } catch {
    // Malformed ratchet JSON reported as a failed check by caller.
    return null;
  }
}

function validateBaselineRecord(raw: Record<string, unknown>): RatchetBaseline | null {
  const nums = [
    raw.maxFileLoc,
    raw.maxFunctionLoc,
    raw.maxParams,
    raw.maxNestingDepth,
    raw.maxCyclomatic,
    raw.maxCognitive,
    raw.maxFileCognitive,
    raw.circularImports,
    raw.swallowedCatches,
    raw.explicitAny,
  ];
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const cov = raw.minFileCoveragePct;
  if (cov !== null && cov !== undefined && (typeof cov !== "number" || !Number.isFinite(cov))) {
    return null;
  }
  return {
    schemaVersion: "1.0.0",
    maxFileLoc: raw.maxFileLoc as number,
    maxFunctionLoc: raw.maxFunctionLoc as number,
    maxParams: raw.maxParams as number,
    maxNestingDepth: raw.maxNestingDepth as number,
    maxCyclomatic: raw.maxCyclomatic as number,
    maxCognitive: raw.maxCognitive as number,
    maxFileCognitive: raw.maxFileCognitive as number,
    circularImports: raw.circularImports as number,
    swallowedCatches: raw.swallowedCatches as number,
    explicitAny: raw.explicitAny as number,
    minFileCoveragePct: typeof cov === "number" ? cov : null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
