/**
 * Repository audit orchestrator. Runs all local checks (and optional --github
 * checks) and produces a deterministic AuditReport.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { runCliAndReproChecks } from "./checks/cliAndRepro.js";
import { runDocsChecks } from "./checks/docs.js";
import { runGitHubChecks } from "./checks/github.js";
import { extractRepoSlug, runPackageJsonChecks } from "./checks/packageJson.js";
import { runWorkflowChecks } from "./checks/workflows.js";
import { DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_SCAN_FILES, listRepoFilesSafe } from "./fsSafe.js";
import type { AuditOptions, AuditReport, AuditSummary, CheckResult } from "./types.js";

/** Default tool version stamped when not explicitly supplied. */
export const TOOL_VERSION = "0.1.0";

/**
 * Audit a local repository directory against the Sovereign public-repo standard.
 */
export async function auditRepo(
  targetDir: string,
  options: AuditOptions = {},
): Promise<AuditReport> {
  const resolvedRoot = assertTargetDir(targetDir);

  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxScanFiles = options.maxScanFiles ?? DEFAULT_MAX_SCAN_FILES;
  const strict = options.strict ?? false;
  const listing = listRepoFilesSafe(resolvedRoot, ".", { maxFiles: maxScanFiles });
  const ctx = {
    rootDir: resolvedRoot,
    maxFileBytes,
    files: listing.files,
  };

  const checks: CheckResult[] = [];
  checks.push(...runDocsChecks(ctx));
  const pkgOut = runPackageJsonChecks(ctx);
  checks.push(...pkgOut.checks);
  checks.push(...runWorkflowChecks(ctx));
  checks.push(...runCliAndReproChecks(ctx, pkgOut.pkg));

  if (options.github) {
    const slug = options.repoSlug ?? extractRepoSlug(pkgOut.pkg?.repository);
    const ghChecks = await runGitHubChecks(slug, options.ghRunner);
    checks.push(...ghChecks);
  }

  checks.sort((a, b) => {
    const catCmp = a.category.localeCompare(b.category);
    return catCmp !== 0 ? catCmp : a.id.localeCompare(b.id);
  });

  const summary = summarizeChecks(checks);
  const passed = evaluatePassed(summary, strict);

  return {
    schemaVersion: "1.0.0",
    toolVersion: options.toolVersion ?? TOOL_VERSION,
    targetName: pkgOut.pkg?.name ?? path.basename(resolvedRoot),
    strict,
    passed,
    summary,
    checks,
  };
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
  return {
    total: checks.length,
    passed,
    failed,
    warnings,
    skipped,
    score,
  };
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
