/**
 * Documentation and GitHub issue template hygiene checks.
 *
 * @packageDocumentation
 */

import { readRepoFileBounded, repoFileExists } from "../fsSafe.js";
import type { CheckResult } from "../types.js";

/** Minimum SECURITY.md length that counts as a substantive policy. */
const MIN_SECURITY_POLICY_CHARS = 120;

/** Context shared across check modules. */
export interface CheckContext {
  readonly rootDir: string;
  readonly maxFileBytes: number;
  readonly files: readonly string[];
  /** Source roots included in architecture, complexity, and TS scans. Defaults to src/. */
  readonly sourceRoots?: readonly string[];
  /** tsconfig path used by TypeScript hygiene and error measurement. */
  readonly tsconfigPath?: string;
}

/** Run required documentation and issue-template checks. */
export function runDocsChecks(ctx: CheckContext): CheckResult[] {
  const results: CheckResult[] = [];
  results.push(checkReadme(ctx));
  results.push(checkSimpleDoc(ctx, "docs.license", "LICENSE", "Add an OSI-approved LICENSE file (e.g. MIT)."));
  results.push(checkSecurityMd(ctx));
  results.push(
    checkSimpleDoc(
      ctx,
      "docs.contributing-md",
      "CONTRIBUTING.md",
      "Add CONTRIBUTING.md documenting setup, verification commands, and coding standards.",
    ),
  );
  results.push(checkChangelogMd(ctx));
  results.push(checkIssueTemplates(ctx));
  return results;
}

function checkReadme(ctx: CheckContext): CheckResult {
  const read = readRepoFileBounded(ctx.rootDir, "README.md", ctx.maxFileBytes);
  if (!read.exists || read.content === null) {
    return {
      id: "docs.readme-md",
      category: "docs",
      status: "fail",
      severity: "error",
      path: "README.md",
      message: "Missing README.md at repository root.",
      remediation: "Create README.md with purpose, installation, usage, and documented limits.",
    };
  }
  const text = read.content.trim();
  if (text.length < MIN_SECURITY_POLICY_CHARS) {
    return {
      id: "docs.readme-md",
      category: "docs",
      status: "warn",
      severity: "warn",
      path: "README.md",
      message: "README.md is very short (< 120 characters).",
      remediation: "Document installation, usage examples, and explicit scope/limitations.",
    };
  }
  const lower = text.toLowerCase();
  const hasUsage = lower.includes("usage") || lower.includes("install") || lower.includes("quick start");
  if (!hasUsage) {
    return {
      id: "docs.readme-md",
      category: "docs",
      status: "warn",
      severity: "warn",
      path: "README.md",
      message: "README.md does not appear to include an Install or Usage section.",
      remediation: "Add clear installation and usage instructions.",
    };
  }
  return {
    id: "docs.readme-md",
    category: "docs",
    status: "pass",
    severity: "info",
    path: "README.md",
    message: "README.md is present with installation/usage documentation.",
  };
}

function checkSecurityMd(ctx: CheckContext): CheckResult {
  const read = readRepoFileBounded(ctx.rootDir, "SECURITY.md", ctx.maxFileBytes);
  if (!read.exists || read.content === null || read.content.trim().length === 0) {
    return {
      id: "docs.security-md",
      category: "docs",
      status: "fail",
      severity: "error",
      path: "SECURITY.md",
      message: "Missing SECURITY.md.",
      remediation: "Add SECURITY.md linking GitHub private vulnerability reporting.",
    };
  }
  const lower = read.content.toLowerCase();
  const hasPrivateReporting =
    lower.includes("security/advisories") ||
    lower.includes("private vulnerability") ||
    lower.includes("security@");
  if (!hasPrivateReporting) {
    return {
      id: "docs.security-md",
      category: "docs",
      status: "warn",
      severity: "warn",
      path: "SECURITY.md",
      message: "SECURITY.md does not reference private vulnerability reporting or a security contact.",
      remediation: "Link GitHub private vulnerability reporting (/security/advisories/new) in SECURITY.md.",
    };
  }
  return {
    id: "docs.security-md",
    category: "docs",
    status: "pass",
    severity: "info",
    path: "SECURITY.md",
    message: "SECURITY.md is present and documents private vulnerability reporting.",
  };
}

function checkSimpleDoc(
  ctx: CheckContext,
  id: string,
  relPath: string,
  remediation: string,
): CheckResult {
  const read = readRepoFileBounded(ctx.rootDir, relPath, ctx.maxFileBytes);
  if (!read.exists || read.content === null || read.content.trim().length === 0) {
    return {
      id,
      category: "docs",
      status: "fail",
      severity: "error",
      path: relPath,
      message: `Missing or empty ${relPath}.`,
      remediation,
    };
  }
  return {
    id,
    category: "docs",
    status: "pass",
    severity: "info",
    path: relPath,
    message: `${relPath} is present.`,
  };
}

const KEEP_A_CHANGELOG_HEADER = /^##\s+\[?(?:Unreleased|v?\d+\.\d+\.\d+)/im;

function checkChangelogMd(ctx: CheckContext): CheckResult {
  const missing = checkSimpleDoc(
    ctx,
    "docs.changelog-md",
    "CHANGELOG.md",
    "Add CHANGELOG.md tracking user-visible changes per release.",
  );
  if (missing.status !== "pass") return missing;
  const read = readRepoFileBounded(ctx.rootDir, "CHANGELOG.md", ctx.maxFileBytes);
  if (read.content !== null && KEEP_A_CHANGELOG_HEADER.test(read.content)) {
    return {
      ...missing,
      message: "CHANGELOG.md is present and uses Keep a Changelog version headers.",
    };
  }
  return {
    id: "docs.changelog-md",
    category: "docs",
    status: "warn",
    severity: "warn",
    path: "CHANGELOG.md",
    message: "CHANGELOG.md is present but does not use Keep a Changelog version headers (`## [X.Y.Z] - YYYY-MM-DD`).",
    remediation:
      "Use Keep a Changelog headers and group notes under Features, Bug fixes, Tax-law updates / Standards, and Changed. See docs/CHANGELOG-STANDARD.md.",
  };
}

function checkIssueTemplates(ctx: CheckContext): CheckResult {
  const bug = repoFileExists(ctx.rootDir, ".github/ISSUE_TEMPLATE/bug_report.yml");
  const feat = repoFileExists(ctx.rootDir, ".github/ISSUE_TEMPLATE/feature_request.yml");
  const cfg = readRepoFileBounded(ctx.rootDir, ".github/ISSUE_TEMPLATE/config.yml", ctx.maxFileBytes);
  const missing: string[] = [];
  if (!bug) missing.push("bug_report.yml");
  if (!feat) missing.push("feature_request.yml");
  if (!cfg.exists) missing.push("config.yml");

  if (missing.length > 0) {
    return {
      id: "docs.issue-templates",
      category: "docs",
      status: "warn",
      severity: "warn",
      path: ".github/ISSUE_TEMPLATE",
      message: `Missing GitHub issue template file(s): ${missing.join(", ")}.`,
      remediation: "Run `sovereign-repo-standard init` to scaffold structured issue templates and config.yml.",
    };
  }
  return {
    id: "docs.issue-templates",
    category: "docs",
    status: "pass",
    severity: "info",
    path: ".github/ISSUE_TEMPLATE",
    message: "Structured GitHub issue templates (bug_report, feature_request, config) are present.",
  };
}
