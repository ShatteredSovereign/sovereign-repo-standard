/**
 * Fail-closed coverage check for explicitly configured roots, tsconfig paths,
 * and extra inputs. Missing or empty configured paths never pass silently.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import { resolveContainedPath } from "../fsSafe.js";
import type { ResolvedScanScope } from "../scanScope.js";
import { unsafeConfiguredPaths } from "../scanScope.js";
import { countSourceFilesUnderRoot } from "../sourceRoots.js";
import type { CheckResult } from "../types.js";

const CHECK_ID = "verification.configured-inputs";

/** Evaluate explicitly configured roots, tsconfig files, and input paths. */
export function evaluateConfiguredInputs(
  rootDir: string,
  files: readonly string[],
  scope: ResolvedScanScope,
): CheckResult {
  if (!scope.rootsExplicit && !scope.tsconfigsExplicit && !scope.inputsExplicit) {
    return skipResult("No explicit source roots, tsconfig, or input paths configured.");
  }
  const issues = collectCoverageIssues(rootDir, files, scope);
  if (issues.length === 0) {
    return passResult(scope);
  }
  return failResult(issues);
}

function collectCoverageIssues(
  rootDir: string,
  files: readonly string[],
  scope: ResolvedScanScope,
): string[] {
  const issues: string[] = [];
  for (const unsafe of unsafeConfiguredPaths(scope)) {
    issues.push(`configured path is unsafe or escapes the repository: ${unsafe}`);
  }
  if (scope.rootsExplicit) issues.push(...rootIssues(rootDir, files, scope.sourceRoots));
  if (scope.tsconfigsExplicit) issues.push(...missingFileIssues(rootDir, scope.tsconfigs, "tsconfig"));
  if (scope.inputsExplicit) issues.push(...missingFileIssues(rootDir, scope.inputs, "input"));
  return issues;
}

function rootIssues(rootDir: string, files: readonly string[], roots: readonly string[]): string[] {
  if (roots.length === 0) {
    return ["explicit roots were configured but the resolved root list is empty"];
  }
  const issues: string[] = [];
  for (const root of roots) {
    const issue = oneRootIssue(rootDir, files, root);
    if (issue !== null) issues.push(issue);
  }
  return issues;
}

function oneRootIssue(rootDir: string, files: readonly string[], root: string): string | null {
  const resolved = resolveContainedPath(rootDir, root === "." ? "." : root);
  if (resolved === null || !directoryExists(resolved)) {
    return `configured root does not exist: ${root}`;
  }
  if (countSourceFilesUnderRoot(files, root) === 0) {
    return `configured root matches zero source files: ${root}`;
  }
  return null;
}

function missingFileIssues(
  rootDir: string,
  paths: readonly string[],
  label: string,
): string[] {
  const issues: string[] = [];
  for (const rel of paths) {
    const resolved = resolveContainedPath(rootDir, rel);
    if (resolved === null || !fileExists(resolved)) {
      issues.push(`configured ${label} does not exist: ${rel}`);
    }
  }
  return issues;
}

function directoryExists(absPath: string): boolean {
  try {
    return fs.statSync(absPath).isDirectory();
  } catch {
    // intentional-fallback: missing configured roots are reported as coverage errors
    return false;
  }
}

function fileExists(absPath: string): boolean {
  try {
    return fs.statSync(absPath).isFile();
  } catch {
    // intentional-fallback: missing configured inputs are reported as coverage errors
    return false;
  }
}

function skipResult(message: string): CheckResult {
  return { id: CHECK_ID, category: "verification", status: "skip", severity: "info", message };
}

function passResult(scope: ResolvedScanScope): CheckResult {
  return {
    id: CHECK_ID,
    category: "verification",
    status: "pass",
    severity: "info",
    message: `Configured inputs exist and match source files (${String(scope.sourceRoots.length)} root(s)).`,
  };
}

function failResult(issues: readonly string[]): CheckResult {
  return {
    id: CHECK_ID,
    category: "verification",
    status: "fail",
    severity: "error",
    message: `Coverage error: ${issues.join("; ")}.`,
    remediation:
      "Create the missing configured root, tsconfig, or input path, or point the config at directories that contain source files.",
    ...(issues[0] !== undefined ? { path: extractPath(issues[0]) } : {}),
  };
}

function extractPath(issue: string): string {
  const idx = issue.lastIndexOf(": ");
  return idx >= 0 ? issue.slice(idx + 2) : issue;
}
