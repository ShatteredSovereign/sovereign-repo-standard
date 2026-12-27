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
  runFailureModeChecks,
  runGitHubChecks,
  runHygieneChecks,
  runPackageJsonChecks,
  runQualityWaveChecks,
  runSecurityChecks,
  runSourceSinkChecks,
  runTsTypeAwareChecks,
  runVerificationChecks,
  runWorkflowChecks,
} from "./checks/index.js";
import {
  buildScopedCheckContext,
  evaluateScanAndTsRatchet,
  measureAuditTsErrors,
  resolveAuditScanScope,
} from "./auditScan.js";
import type { TsErrorSnapshot } from "./auditScan.js";
import { loadStandardConfig } from "./config.js";
import { DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_SCAN_FILES, listRepoFilesSafe } from "./fsSafe.js";
import { listChangedFilesSinceBase } from "./gitDiff.js";
import { runGuardrailsAudit } from "./checks/guardrails.js";
import { evaluateRatchet } from "./ratchet.js";
import { evaluateScanCompleteness, reconcileScanAccounting } from "./scanAccounting.js";
import type { GuardrailsCheckOptions } from "./checks/guardrails.js";
import type { ListDirResult } from "./fsSafe.js";
import type {
  ArchitectureSummary,
  AuditOptions,
  AuditReport,
  AuditSummary,
  CheckResult,
  GitFilesRunner,
  GuardrailsSecretsAccounting,
  ScanAccounting,
  StageScanAccounting,
  StandardConfig,
} from "./types.js";

/** Default tool version stamped when not explicitly supplied. */
export const TOOL_VERSION = "0.7.0";

/**
 * Audit a local repository directory against the Sovereign public-repo standard.
 */
export async function auditRepo(
  targetDir: string,
  options: AuditOptions = {},
): Promise<AuditReport> {
  const resolvedRoot = assertTargetDir(targetDir);
  if (options.offline === true && options.github === true) {
    throw new Error("Cannot combine --offline with --github (GitHub checks require network access).");
  }
  const opts = normalizeAuditOptions(options);
  const local = runLocalAuditChecks(resolvedRoot, opts, options);

  if (options.github) {
    const slug = options.repoSlug ?? extractRepoSlug(local.repository);
    local.checks.push(...(await runGitHubChecks(slug, options.ghRunner)));
  }

  sortChecks(local.checks);
  const summary = summarizeChecks(local.checks);

  return {
    schemaVersion: "1.0.0",
    toolVersion: opts.toolVersion,
    targetName: local.targetName,
    strict: opts.strict,
    passed: evaluatePassed(summary, opts.strict),
    summary,
    checks: local.checks,
    metrics: local.metrics,
    ...(local.ratchet !== undefined ? { ratchet: local.ratchet } : {}),
    scanAccounting: local.scanAccounting,
    tsErrors: {
      available: local.tsErrors.available,
      total: local.tsErrors.total,
      byFile: local.tsErrors.byFile,
    },
    ...(local.baseRef !== undefined ? { baseRef: local.baseRef, changedFiles: local.changedFiles } : {}),
  };
}

function runLocalAuditChecks(
  resolvedRoot: string,
  opts: ReturnType<typeof normalizeAuditOptions>,
  options: AuditOptions,
): {
  readonly checks: CheckResult[];
  readonly metrics: ArchitectureSummary;
  readonly ratchet: ReturnType<typeof evaluateRatchet>["evaluation"];
  readonly scanAccounting: ScanAccounting;
  readonly tsErrors: TsErrorSnapshot;
  readonly targetName: string;
  readonly repository: unknown;
  readonly baseRef?: string;
  readonly changedFiles?: readonly string[];
} {
  const listing = listRepoFilesSafe(resolvedRoot, ".", { maxFiles: opts.maxScanFiles });
  const diffScope = resolveDiffScope(resolvedRoot, listing.files, options);
  const config = loadStandardConfig(resolvedRoot, opts.maxFileBytes, pickConfigOverrides(options));
  const scope = resolveAuditScanScope(config.scanScope, options);
  const ctx = buildScopedCheckContext(resolvedRoot, opts.maxFileBytes, listing.files, scope);
  const fileCtx = buildScopedCheckContext(resolvedRoot, opts.maxFileBytes, diffScope.scopedFiles, scope);

  const pkgOut = runPackageJsonChecks(ctx);
  const archOut = runArchitectureChecks(fileCtx, config.thresholds);
  const secOut = runSecurityChecks(fileCtx, config.security);
  const guardrailsOut = runGuardrailsAudit(resolvedRoot, opts.maxFileBytes, opts.guardrails);
  const verifyOut = runVerificationChecks(ctx, pkgOut.pkg, config.thresholds);
  const scanAccounting = buildScanAccounting({
    rootDir: resolvedRoot,
    listing,
    architecture: archOut.accounting,
    security: secOut.accounting,
    guardrailsSecrets: guardrailsOut.secretsAccounting,
    gitFilesRunner: options.gitFilesRunner,
  });
  const metrics: ArchitectureSummary = { ...archOut.summary, minFileCoveragePct: verifyOut.minFileCoveragePct };
  const ratchetOut = evaluateRatchet(resolvedRoot, opts.maxFileBytes, metrics);
  const tsErrors = measureAuditTsErrors({
    rootDir: resolvedRoot,
    files: listing.files,
    scope,
    options,
    maxFileBytes: opts.maxFileBytes,
  });
  const scanAndTs = evaluateScanAndTsRatchet({
    rootDir: resolvedRoot,
    files: listing.files,
    scope,
    maxFileBytes: opts.maxFileBytes,
    tsErrors,
  });
  const tsChecks = runTsTypeAwareChecks({
    rootDir: resolvedRoot,
    files: fileCtx.files,
    sourceRoots: scope.sourceRoots,
    ...(options.tsModule !== undefined ? { tsModule: options.tsModule as never } : {}),
  });

  const checks: CheckResult[] = [
    ...runDocsChecks(ctx), ...pkgOut.checks, ...runWorkflowChecks(ctx), ...runCliAndReproChecks(ctx, pkgOut.pkg),
    ...archOut.checks, ...runDesignChecks(fileCtx, archOut.analyzed, config.design), ...runHygieneChecks(fileCtx, pkgOut.pkg, archOut.files),
    ...secOut.checks, ...runQualityWaveChecks(fileCtx), ...tsChecks, ...guardrailsOut.checks,
    ...runFailureModeChecks(fileCtx), ...runSourceSinkChecks(fileCtx), evaluateScanCompleteness(scanAccounting),
    ...scanAndTs, ...verifyOut.checks, ratchetOut.check,
  ];
  return {
    checks,
    metrics,
    ratchet: ratchetOut.evaluation,
    scanAccounting,
    tsErrors,
    targetName: pkgOut.pkg?.name ?? path.basename(resolvedRoot),
    repository: pkgOut.pkg?.repository,
    ...(diffScope.baseRef !== undefined ? { baseRef: diffScope.baseRef, changedFiles: diffScope.changedFiles } : {}),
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
    guardrails: {
      ...(options.guardrails ?? {}),
      ...(options.offline === true ? { offline: true } : {}),
    },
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

function pickConfigOverrides(options: AuditOptions): StandardConfig {
  return {
    ...(options.thresholds !== undefined ? { thresholds: options.thresholds } : {}),
    ...(options.design !== undefined ? { design: options.design } : {}),
    ...(options.security !== undefined ? { security: options.security } : {}),
  };
}

interface BuildScanAccountingArgs {
  readonly rootDir: string;
  readonly listing: ListDirResult;
  readonly architecture: StageScanAccounting;
  readonly security: StageScanAccounting & { readonly skippedIgnored: number };
  readonly guardrailsSecrets: GuardrailsSecretsAccounting | undefined;
  readonly gitFilesRunner: GitFilesRunner | undefined;
}

function buildScanAccounting(args: BuildScanAccountingArgs): ScanAccounting {
  return reconcileScanAccounting({
    rootDir: args.rootDir,
    listing: args.listing,
    architecture: args.architecture,
    security: args.security,
    ...(args.guardrailsSecrets !== undefined ? { guardrailsSecrets: args.guardrailsSecrets } : {}),
    ...(args.gitFilesRunner !== undefined ? { gitFilesRunner: args.gitFilesRunner } : {}),
  });
}

function resolveDiffScope(
  resolvedRoot: string,
  allFiles: readonly string[],
  options: AuditOptions,
): { readonly scopedFiles: readonly string[]; readonly baseRef?: string; readonly changedFiles?: readonly string[] } {
  if (options.baseRef === undefined) {
    return { scopedFiles: allFiles };
  }
  const changed = listChangedFilesSinceBase(resolvedRoot, options.baseRef, options.gitDiffRunner);
  const changedSet = new Set(changed);
  const scopedFiles = allFiles.filter((file) => changedSet.has(file));
  return { scopedFiles, baseRef: options.baseRef, changedFiles: changed };
}
