/**
 * GitHub Actions CI and release workflow hygiene checks:
 * - ci.yml and release.yml presence
 * - explicit least-privilege permissions
 * - OIDC Trusted Publishing (id-token: write, no legacy NPM_TOKEN)
 * - deterministic npm ci
 * - non-floating action refs
 * - inline secret leak detection
 *
 * Uses linear line-by-line parsing with comment stripping so commented lines
 * cannot spoof compliance and hostile YAML cannot trigger ReDoS.
 *
 * @packageDocumentation
 */

import { readRepoFileBounded } from "../fsSafe.js";
import type { CheckResult } from "../types.js";
import type { CheckContext } from "./docs.js";

const FLOATING_REFS = new Set(["main", "master", "latest", "head", "develop", "dev"]);

const SECRET_LITERAL_PATTERNS: readonly RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bnpm_[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-(?:live|test|proj)?[A-Za-z0-9_-]{20,}\b/,
];

/** Strip YAML comments and invisible zero-width characters line by line. */
export function stripYamlComments(raw: string): string[] {
  const cleaned = raw.replace(/[\u200B-\u200D\uFEFF]/g, "");
  return cleaned.split(/\r?\n/).map(stripYamlLineComment);
}

function stripYamlLineComment(line: string): string {
  const st = { quote: null as string | null };
  for (let i = 0; i < line.length; i += 1) {
    if (isLineCommentStart(line, i, st)) return line.slice(0, i);
  }
  return line;
}

function isLineCommentStart(line: string, i: number, st: { quote: string | null }): boolean {
  const ch = line[i];
  if (st.quote !== null) {
    if (ch === st.quote) st.quote = null;
    return false;
  }
  if (ch === "'" || ch === '"') {
    st.quote = ch;
    return false;
  }
  return ch === "#" && isCommentBoundary(line, i);
}

function isCommentBoundary(line: string, i: number): boolean {
  return i === 0 || line[i - 1] === " " || line[i - 1] === "\t";
}

/** Check GitHub Actions workflows for CI coverage, pinned actions, minimal permissions, and OIDC publishing. */
export function runWorkflowChecks(ctx: CheckContext): CheckResult[] {
  const workflowFiles = ctx.files.filter(
    (f) => f.startsWith(".github/workflows/") && (f.endsWith(".yml") || f.endsWith(".yaml")),
  );

  if (workflowFiles.length === 0) {
    return [
      {
        id: "workflows.present",
        category: "workflows",
        status: "fail",
        severity: "error",
        path: ".github/workflows",
        message: "No GitHub Actions workflow files found in .github/workflows/.",
        remediation: "Run `sovereign-repo-standard init` to add ci.yml and OIDC-ready release.yml.",
      },
    ];
  }

  const parsedWorkflows = workflowFiles.map((filePath) => {
    const read = readRepoFileBounded(ctx.rootDir, filePath, ctx.maxFileBytes);
    const lines = read.content !== null ? stripYamlComments(read.content) : [];
    return { filePath, raw: read.content ?? "", lines };
  });

  const results: CheckResult[] = [];
  results.push(checkCiWorkflow(parsedWorkflows));
  results.push(checkReleaseOidc(parsedWorkflows));
  results.push(checkPermissions(parsedWorkflows));
  results.push(checkPinnedActions(parsedWorkflows));
  results.push(checkNpmCi(parsedWorkflows));
  results.push(checkNoLeakedSecrets(parsedWorkflows));
  return results;
}

interface ParsedWorkflow {
  readonly filePath: string;
  readonly raw: string;
  readonly lines: readonly string[];
}

function checkCiWorkflow(workflows: readonly ParsedWorkflow[]): CheckResult {
  const ci = workflows.find((w) => /\/ci\.ya?ml$/i.test(w.filePath));
  if (!ci) {
    return {
      id: "workflows.ci-present",
      category: "workflows",
      status: "fail",
      severity: "error",
      path: ".github/workflows/ci.yml",
      message: "Missing .github/workflows/ci.yml.",
      remediation: "Add .github/workflows/ci.yml running typecheck, lint, test, and build across OS matrix.",
    };
  }
  const body = ci.lines.join("\n");
  const hasMatrix = body.includes("ubuntu-latest") && body.includes("windows-latest");
  if (!hasMatrix) {
    return {
      id: "workflows.ci-present",
      category: "workflows",
      status: "warn",
      severity: "warn",
      path: ci.filePath,
      message: "ci.yml is present, but does not appear to test both ubuntu-latest and windows-latest.",
      remediation: "Add a cross-platform matrix covering ubuntu-latest and windows-latest (and macos-latest).",
    };
  }
  return {
    id: "workflows.ci-present",
    category: "workflows",
    status: "pass",
    severity: "info",
    path: ci.filePath,
    message: "ci.yml is present with cross-platform CI matrix.",
  };
}

function checkReleaseOidc(workflows: readonly ParsedWorkflow[]): CheckResult {
  const rel = workflows.find((w) => /\/(?:release|publish)\.ya?ml$/i.test(w.filePath));
  if (!rel) {
    return {
      id: "workflows.release-oidc",
      category: "workflows",
      status: "warn",
      severity: "warn",
      path: ".github/workflows/release.yml",
      message: "No release.yml / publish.yml workflow found.",
      remediation: "Add .github/workflows/release.yml with OIDC Trusted Publishing (permissions: id-token: write).",
    };
  }
  const hasIdTokenWrite = rel.lines.some((line) => /^\s*id-token\s*:\s*write\s*$/i.test(line));
  const usesLegacyToken = rel.lines.some((line) => /\b(?:NPM_TOKEN|NODE_AUTH_TOKEN)\b/.test(line));
  if (!hasIdTokenWrite) {
    return {
      id: "workflows.release-oidc",
      category: "workflows",
      status: "fail",
      severity: "error",
      path: rel.filePath,
      message: "Release workflow does not declare OIDC permission `id-token: write`.",
      remediation: "Configure npm Trusted Publishing with `id-token: write` and remove static NPM_TOKEN secrets.",
    };
  }
  if (usesLegacyToken) {
    return {
      id: "workflows.release-oidc",
      category: "workflows",
      status: "warn",
      severity: "warn",
      path: rel.filePath,
      message: "Release workflow declares id-token: write but still references NPM_TOKEN / NODE_AUTH_TOKEN.",
      remediation: "Remove legacy static npm tokens once OIDC Trusted Publishing is active.",
    };
  }
  return {
    id: "workflows.release-oidc",
    category: "workflows",
    status: "pass",
    severity: "info",
    path: rel.filePath,
    message: "Release workflow is configured for OIDC Trusted Publishing (id-token: write, no static NPM_TOKEN).",
  };
}

function checkPermissions(workflows: readonly ParsedWorkflow[]): CheckResult {
  const missingPerm: string[] = [];
  for (const wf of workflows) {
    const hasPermissions = wf.lines.some((line) => /^\s*permissions\s*:/i.test(line));
    if (!hasPermissions) {
      missingPerm.push(wf.filePath);
    }
  }
  if (missingPerm.length > 0) {
    return {
      id: "workflows.permissions",
      category: "workflows",
      status: "fail",
      severity: "error",
      path: missingPerm[0] ?? ".github/workflows",
      message: `Workflow(s) missing explicit top-level or job permissions block: ${missingPerm.join(", ")}.`,
      remediation: "Declare least-privilege permissions (e.g. `permissions: { contents: read }`) in every workflow.",
    };
  }
  return {
    id: "workflows.permissions",
    category: "workflows",
    status: "pass",
    severity: "info",
    path: ".github/workflows",
    message: "All workflow files declare explicit permissions.",
  };
}

function checkPinnedActions(workflows: readonly ParsedWorkflow[]): CheckResult {
  const badRefs = workflows.flatMap(collectUnpinnedRefs);
  if (badRefs.length > 0) {
    return {
      id: "workflows.pinned-actions",
      category: "workflows",
      status: "fail",
      severity: "error",
      path: ".github/workflows",
      message: `Workflow uses unpinned or floating action ref(s): ${badRefs.slice(0, 5).join(", ")}.`,
      remediation: "Pin GitHub Actions to a version tag (e.g. @v4) or full 40-character commit SHA.",
    };
  }
  return {
    id: "workflows.pinned-actions",
    category: "workflows",
    status: "pass",
    severity: "info",
    path: ".github/workflows",
    message: "All GitHub Actions uses references are pinned to version tags or commit SHAs.",
  };
}

function collectUnpinnedRefs(wf: ParsedWorkflow): string[] {
  const bad: string[] = [];
  for (const line of wf.lines) {
    const issue = inspectUsesLine(wf.filePath, line);
    if (issue !== null) bad.push(issue);
  }
  return bad;
}

function inspectUsesLine(filePath: string, line: string): string | null {
  const match = /^\s*(?:-\s*)?uses\s*:\s*['"]?([^\s'"]+)['"]?/.exec(line);
  const spec = match?.[1];
  if (!spec || spec.startsWith("./") || spec.startsWith("docker://")) return null;
  const atIdx = spec.lastIndexOf("@");
  if (atIdx === -1) return `${filePath}: ${spec} (unpinned)`;
  const ref = spec.slice(atIdx + 1).toLowerCase();
  return !ref || FLOATING_REFS.has(ref) ? `${filePath}: ${spec}` : null;
}

function checkNpmCi(workflows: readonly ParsedWorkflow[]): CheckResult {
  const badInstall: string[] = [];
  for (const wf of workflows) {
    const usesNpmInstall = wf.lines.some((line) => /\bnpm\s+(?:install|i)(?:\s|$)/.test(line));
    const usesNpmCi = wf.lines.some((line) => /\bnpm\s+ci(?:\s|$)/.test(line));
    if (usesNpmInstall && !usesNpmCi) {
      badInstall.push(wf.filePath);
    }
  }
  if (badInstall.length > 0) {
    return {
      id: "workflows.npm-ci",
      category: "workflows",
      status: "fail",
      severity: "error",
      path: badInstall[0] ?? ".github/workflows",
      message: `Workflow uses npm install instead of deterministic npm ci: ${badInstall.join(", ")}.`,
      remediation: "Use `npm ci` in CI and release workflows for lockfile-reproducible installs.",
    };
  }
  return {
    id: "workflows.npm-ci",
    category: "workflows",
    status: "pass",
    severity: "info",
    path: ".github/workflows",
    message: "Workflows use deterministic npm ci (no bare npm install).",
  };
}

function checkNoLeakedSecrets(workflows: readonly ParsedWorkflow[]): CheckResult {
  const leaked: string[] = [];
  for (const wf of workflows) {
    for (const pattern of SECRET_LITERAL_PATTERNS) {
      if (pattern.test(wf.raw)) {
        leaked.push(wf.filePath);
        break;
      }
    }
  }
  if (leaked.length > 0) {
    return {
      id: "workflows.no-leaked-secrets",
      category: "workflows",
      status: "fail",
      severity: "error",
      path: leaked[0] ?? ".github/workflows",
      message: `Potential hardcoded secret/token detected in workflow file(s): ${leaked.join(", ")}.`,
      remediation: "Revoke the exposed credential immediately and use OIDC or GitHub Actions Secrets.",
    };
  }
  return {
    id: "workflows.no-leaked-secrets",
    category: "workflows",
    status: "pass",
    severity: "info",
    path: ".github/workflows",
    message: "No hardcoded tokens or secret literals found in workflow files.",
  };
}
