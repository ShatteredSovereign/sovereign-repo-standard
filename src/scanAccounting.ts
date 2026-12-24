/**
 * Authoritative file-count reconciliation and fail-closed scan completeness checks.
 *
 * Ensures an audit cannot silently pass on a partial scan (e.g. 3 of 71 files)
 * caused by walk caps, unreadable directories/files, byte truncation, or
 * git ls-files failures.
 *
 * @packageDocumentation
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { IGNORED_DIRS } from "./fsSafe.js";
import type { ListDirResult } from "./fsSafe.js";
import type {
  CheckResult,
  GitFilesRunner,
  GuardrailsSecretsAccounting,
  ScanAccounting,
  StageScanAccounting,
} from "./types.js";

const GIT_REV_PARSE_TIMEOUT_MS = 10_000;
const GIT_LS_FILES_TIMEOUT_MS = 30_000;
const GIT_LS_FILES_MAX_BUFFER = 64 * 1024 * 1024;
const MAX_SAMPLE_ITEMS = 5;

/** Input bundle for reconciling repository-wide scan accounting. */
export interface ReconcileScanInput {
  readonly rootDir: string;
  readonly listing: ListDirResult;
  readonly architecture: StageScanAccounting;
  readonly security: StageScanAccounting & { readonly skippedIgnored: number };
  readonly guardrailsSecrets?: GuardrailsSecretsAccounting;
  readonly gitFilesRunner?: GitFilesRunner;
}

/**
 * Query git for the authoritative file list in rootDir, distinguishing non-repos from git errors.
 * The list is git-listed files: tracked (cached) files plus untracked files that are not
 * gitignored, so a newly written file that has not been staged yet is still reconciled.
 */
export function listGitTrackedFiles(rootDir: string): ReturnType<GitFilesRunner> {
  if (!isInsideGitWorkTree(rootDir)) {
    return { isGitRepo: false, files: [] };
  }
  try {
    const stdout = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
      cwd: rootDir,
      encoding: "utf8",
      maxBuffer: GIT_LS_FILES_MAX_BUFFER,
      timeout: GIT_LS_FILES_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const files = [...new Set(stdout.split("\0").filter((entry) => entry.length > 0))];
    return { isGitRepo: true, files };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { isGitRepo: true, files: [], error: msg };
  }
}

function isInsideGitWorkTree(rootDir: string): boolean {
  try {
    const out = execFileSync("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: rootDir,
      encoding: "utf8",
      timeout: GIT_REV_PARSE_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return out.trim() === "true";
  } catch {
    return false;
  }
}

function hasIgnoredSegment(relPath: string): boolean {
  return relPath.split("/").some((seg) => IGNORED_DIRS.has(seg));
}

function classifyMissingTracked(rootDir: string, relPath: string): "missing" | "absent-or-symlink" {
  try {
    const st = fs.lstatSync(path.join(rootDir, relPath));
    return st.isSymbolicLink() ? "absent-or-symlink" : "missing";
  } catch (err: unknown) {
    const code = err instanceof Error && "code" in err ? (err as NodeJS.ErrnoException).code : undefined;
    return code === "ENOENT" ? "absent-or-symlink" : "missing";
  }
}

function findMissingFromWalk(
  rootDir: string,
  trackedFiles: readonly string[],
  walkedSet: ReadonlySet<string>,
): string[] {
  const missing: string[] = [];
  for (const rel of trackedFiles) {
    if (walkedSet.has(rel) || hasIgnoredSegment(rel)) continue;
    if (classifyMissingTracked(rootDir, rel) === "missing") {
      missing.push(rel);
    }
  }
  return missing.sort();
}

/** Reconcile walked files against git authority and per-stage file accounting. */
export function reconcileScanAccounting(input: ReconcileScanInput): ScanAccounting {
  const runner = input.gitFilesRunner ?? listGitTrackedFiles;
  const git = runner(input.rootDir);
  const walkedSet = new Set(input.listing.files);
  const missingFromWalk =
    git.isGitRepo && git.error === undefined
      ? findMissingFromWalk(input.rootDir, git.files, walkedSet)
      : [];
  const authority = git.isGitRepo ? "git" : "filesystem";
  const authoritativeTotal = input.listing.files.length + missingFromWalk.length;

  const base: Omit<ScanAccounting, "complete"> = {
    authority,
    authoritativeTotal,
    walkedFiles: input.listing.files.length,
    missingFromWalk,
    walkTruncated: input.listing.truncated,
    skippedDepth: input.listing.skippedDepth,
    skippedSymlinks: input.listing.skippedSymlinks,
    unreadableDirs: input.listing.unreadableDirs,
    ...(git.error !== undefined ? { gitError: git.error } : {}),
    architecture: input.architecture,
    security: input.security,
    ...(input.guardrailsSecrets !== undefined ? { guardrailsSecrets: input.guardrailsSecrets } : {}),
  };

  return { ...base, complete: collectIncompletenessReasons(base).length === 0 };
}

function formatSample(items: readonly string[]): string {
  const shown = items.slice(0, MAX_SAMPLE_ITEMS).join(", ");
  return items.length > MAX_SAMPLE_ITEMS ? `${shown}, and ${String(items.length - MAX_SAMPLE_ITEMS)} more` : shown;
}

function collectWalkReasons(a: Omit<ScanAccounting, "complete">, reasons: string[]): void {
  if (a.gitError !== undefined) {
    reasons.push(`git ls-files failed inside git work tree (${a.gitError})`);
  }
  if (a.walkTruncated) {
    const depthNote = a.skippedDepth > 0 ? `; ${String(a.skippedDepth)} dir(s) exceeded maxDepth` : "";
    reasons.push(`directory walk truncated at maxFiles/maxDepth cap${depthNote}`);
  }
  if (a.unreadableDirs.length > 0) {
    reasons.push(`${String(a.unreadableDirs.length)} unreadable dir(s): ${formatSample(a.unreadableDirs)}`);
  }
  if (a.missingFromWalk.length > 0) {
    reasons.push(`${String(a.missingFromWalk.length)} git-listed file(s) missing from walk: ${formatSample(a.missingFromWalk)}`);
  }
}

function collectStageReasons(label: string, stage: StageScanAccounting, reasons: string[]): void {
  if (stage.unreadable.length > 0) {
    reasons.push(`${String(stage.unreadable.length)} ${label} file(s) unreadable: ${formatSample(stage.unreadable)}`);
  }
  if (stage.truncated.length > 0) {
    reasons.push(`${String(stage.truncated.length)} ${label} file(s) truncated at maxFileBytes: ${formatSample(stage.truncated)}`);
  }
  if (stage.checked + stage.unreadable.length !== stage.candidates) {
    reasons.push(`${label} checked ${String(stage.checked)} of ${String(stage.candidates)} candidate file(s)`);
  }
}

function collectGuardrailsReasons(g: GuardrailsSecretsAccounting | undefined, reasons: string[]): void {
  if (g === undefined) return;
  const unreadable = g.skippedByReason["unreadable"] ?? 0;
  const oversized = (g.skippedByReason["too-large"] ?? 0) + (g.skippedByReason["oversized"] ?? 0);
  if (unreadable > 0) {
    reasons.push(`guardrails secret scan skipped ${String(unreadable)} unreadable file(s)`);
  }
  if (oversized > 0) {
    reasons.push(`guardrails secret scan skipped ${String(oversized)} oversized file(s)`);
  }
  if (g.checked + g.skipped !== g.total) {
    reasons.push(`guardrails secret scan accounted for ${String(g.checked + g.skipped)} of ${String(g.total)} file(s)`);
  }
}

function collectIncompletenessReasons(a: Omit<ScanAccounting, "complete">): string[] {
  const reasons: string[] = [];
  collectWalkReasons(a, reasons);
  collectStageReasons("architecture", a.architecture, reasons);
  collectStageReasons("security", a.security, reasons);
  collectGuardrailsReasons(a.guardrailsSecrets, reasons);
  return reasons;
}

/** Produce the fail-closed verification.scan-completeness CheckResult. */
export function evaluateScanCompleteness(accounting: ScanAccounting): CheckResult {
  const reasons = collectIncompletenessReasons(accounting);
  if (reasons.length === 0) {
    return {
      id: "verification.scan-completeness",
      category: "verification",
      status: "pass",
      severity: "info",
      message: `Reconciled ${formatScanAccountingLine(accounting)}; zero silent drops or truncations.`,
    };
  }
  return {
    id: "verification.scan-completeness",
    category: "verification",
    status: "fail",
    severity: "error",
    message: `Incomplete scan (${formatScanAccountingLine(accounting)}): ${reasons.join("; ")}.`,
    remediation:
      "Raise maxScanFiles/maxFileBytes, fix unreadable file/directory permissions, or ensure git ls-files succeeds so every candidate file is checked.",
  };
}

/** Format a compact single-line file-accounting summary for text and Markdown reports. */
export function formatScanAccountingLine(a: ScanAccounting): string {
  const parts = [
    `${String(a.walkedFiles)} of ${String(a.authoritativeTotal)} ${a.authority} file(s) walked`,
    `src ${String(a.architecture.checked)}/${String(a.architecture.candidates)}`,
    `security ${String(a.security.checked)}/${String(a.security.candidates)}`,
  ];
  if (a.guardrailsSecrets !== undefined) {
    const g = a.guardrailsSecrets;
    const skipNote = g.skipped > 0 ? `, ${String(g.skipped)} skipped` : "";
    parts.push(`secrets ${String(g.checked)}/${String(g.total)}${skipNote}`);
  }
  if (a.skippedSymlinks > 0) {
    parts.push(`${String(a.skippedSymlinks)} skipped symlink(s)`);
  }
  return parts.join(" | ");
}
