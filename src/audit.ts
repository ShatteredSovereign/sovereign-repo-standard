/**
 * Repository audit orchestrator. Runs all local hygiene, architecture,
 * complexity, verification, ratchet (and optional --github) checks and
 * produces a deterministic AuditReport.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  extractRepoSlug,
  runArchitectureChecks,
  runCliAndReproChecks,
  runDesignChecks,
  runDocsChecks,
  runGitHubChecks,
  runHygieneChecks,
  runPackageJsonChecks,
  runSecurityChecks,
  runVerificationChecks,
  runWorkflowChecks,
} from "./checks/index.js";
import { loadStandardConfig } from "./config.js";
import { DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_SCAN_FILES, listRepoFilesSafe } from "./fsSafe.js";
import { runQualityWaveChecks } from "./checks/qualityWave.js";
import { runGuardrailsChecks } from "./checks/guardrails.js";
import { evaluateRatchet } from "./ratchet.js";
import type { GuardrailsCheckOptions } from "./checks/guardrails.js";
import type {
  ArchitectureSummary,
  AuditOptions,
  AuditReport,
  AuditSummary,
  CheckResult,
} from "./types.js";

/** Default tool version stamped when not explicitly supplied. */
export const TOOL_VERSION = "0.5.0";

/**
 * Audit a local repository directory against the Sovereign public-repo standard.
 */
export async function auditRepo(
  targetDir: string,
  options: AuditOptions = {},
): Promise<AuditReport> {
  const resolvedRoot = assertTargetDir(targetDir);
  const opts = normalizeAuditOptions(options);
  const { maxFileBytes, maxScanFiles, strict } = opts;
  const listing = listRepoFilesSafe(resolvedRoot, ".", { maxFiles: maxScanFiles });
  const ctx = { rootDir: resolvedRoot, maxFileBytes, files: listing.files };
  const config = loadStandardConfig(resolvedRoot, maxFileBytes, {
    ...(options.thresholds !== undefined ? { thresholds: options.thresholds } : {}),
    ...(options.design !== undefined ? { design: options.design } : {}),
    ...(options.security !== undefined ? { security: options.security } : {}),
  });
  const { thresholds } = config;

  const checks: CheckResult[] = [...runDocsChecks(ctx)];
  const pkgOut = runPackageJsonChecks(ctx);
  checks.push(...pkgOut.checks);
  checks.push(...runWorkflowChecks(ctx));
  checks.push(...runCliAndReproChecks(ctx, pkgOut.pkg));

  const archOut = runArchitectureChecks(ctx, thresholds);
  checks.push(...archOut.checks);
  checks.push(...runDesignChecks(ctx, archOut.analyzed, config.design));
  checks.push(...runHygieneChecks(ctx, pkgOut.pkg, archOut.files));
  checks.push(...runSecurityChecks(ctx, config.security));

  checks.push(...runQualityWaveChecks(ctx), ...runGuardrailsChecks(resolvedRoot, maxFileBytes, opts.guardrails));

  const verifyOut = runVerificationChecks(ctx, pkgOut.pkg, thresholds);
  checks.push(...verifyOut.checks);

  const metrics: ArchitectureSummary = {
    ...archOut.summary,
    minFileCoveragePct: verifyOut.minFileCoveragePct,
  };
  const ratchetOut = evaluateRatchet(resolvedRoot, maxFileBytes, metrics);
  checks.push(ratchetOut.check);

  if (options.github) {
    const slug = options.repoSlug ?? extractRepoSlug(pkgOut.pkg?.repository);
    checks.push(...(await runGitHubChecks(slug, options.ghRunner)));
  }

  sortChecks(checks);
  const summary = summarizeChecks(checks);

  return {
    schemaVersion: "1.0.0",
    toolVersion: opts.toolVersion,
    targetName: pkgOut.pkg?.name ?? path.basename(resolvedRoot),
    strict,
    passed: evaluatePassed(summary, strict),
    summary,
    checks,
    metrics,
    ...(ratchetOut.evaluation !== undefined ? { ratchet: ratchetOut.evaluation } : {}),
  };
}

function normalizeAuditOptions(options: AuditOptions): {
  readonly maxFileBytes: number;
  readonly maxScanFiles: number;
  readonly strict: boolean;
  readonly toolVersion: string;
  readonly guardrails: GuardrailsCheckOptions;
} {
  return {
    maxFileBytes: options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
    maxScanFiles: options.maxScanFiles ?? DEFAULT_MAX_SCAN_FILES,
    strict: options.strict ?? false,
    toolVersion: options.toolVersion ?? TOOL_VERSION,
    guardrails: options.guardrails ?? {},
  };
}

function sortChecks(checks: CheckResult[]): void {
  checks.sort((a, b) => {
    const catCmp = a.category.localeCompare(b.category);
    return catCmp !== 0 ? catCmp : a.id.localeCompare(b.id);
  });
}

function summarizeChecks(checks: readonly CheckResult[]): AuditSummary {
  let passed = 0;
  let failed = 0;
  let warnings = 0;
  let skipped = 0;
  for (const c of checks) {
    if (c.status === "pass") passed += 1;
    else if (c.status === "fail") failed += 1;
    else if (c.status === "warn") warnings += 1;
    else skipped += 1;
  }
  const evaluated = checks.length - skipped;
  const score = evaluated === 0 ? 100 : Math.round((passed / evaluated) * 100);
  return { total: checks.length, passed, failed, warnings, skipped, score };
}

function assertTargetDir(targetDir: string): string {
  const resolvedRoot = path.resolve(targetDir);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error(`Target path is not an existing directory: ${targetDir}`);
  }
  return resolvedRoot;
}

function evaluatePassed(summary: AuditSummary, strict: boolean): boolean {
  return strict ? summary.failed === 0 && summary.warnings === 0 : summary.failed === 0;
}
