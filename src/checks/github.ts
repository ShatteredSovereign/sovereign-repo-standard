/**
 * Optional online GitHub repository metadata checks via the gh CLI.
 * Only executed when the caller explicitly passes --github / { github: true }.
 *
 * @packageDocumentation
 */

import { execFile } from "node:child_process";
import type { CheckResult, GhCommandRunner } from "../types.js";

/** Default gh CLI runner using execFile (no shell interpolation). */
export const defaultGhRunner: GhCommandRunner = (args) =>
  new Promise((resolve) => {
    execFile("gh", [...args], { timeout: 10_000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const code = typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1;
        resolve({ exitCode: code, stdout: String(stdout ?? ""), stderr: String(stderr ?? err.message) });
        return;
      }
      resolve({ exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });

/**
 * Query GitHub rulesets and security settings for owner/repo via gh api.
 */
export async function runGitHubChecks(
  repoSlug: string | null,
  runner: GhCommandRunner = defaultGhRunner,
): Promise<CheckResult[]> {
  if (!repoSlug || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoSlug)) {
    return [
      {
        id: "github.repo-slug",
        category: "github",
        status: "fail",
        severity: "error",
        message: "Could not determine a valid GitHub owner/repo slug for --github checks.",
        remediation: "Set package.json repository.url or pass --repo owner/name.",
      },
    ];
  }

  const results: CheckResult[] = [];
  results.push(await checkSecurityAnalysis(repoSlug, runner));
  results.push(await checkRulesets(repoSlug, runner));
  return results;
}

async function checkSecurityAnalysis(repoSlug: string, runner: GhCommandRunner): Promise<CheckResult> {
  const res = await runner(["api", `repos/${repoSlug}`]);
  if (res.exitCode !== 0) {
    return {
      id: "github.security-settings",
      category: "github",
      status: "warn",
      severity: "warn",
      message: `Could not query GitHub repo metadata for ${repoSlug}: ${res.stderr.trim() || "gh api failed"}.`,
      remediation: "Authenticate with `gh auth login` and verify repository access.",
    };
  }
  try {
    const data = JSON.parse(res.stdout) as {
      security_and_analysis?: {
        secret_scanning?: { status?: string };
        secret_scanning_push_protection?: { status?: string };
      };
    };
    const sec = data.security_and_analysis;
    const scanning = sec?.secret_scanning?.status === "enabled";
    const pushProt = sec?.secret_scanning_push_protection?.status === "enabled";
    if (!scanning || !pushProt) {
      return {
        id: "github.security-settings",
        category: "github",
        status: "fail",
        severity: "error",
        message: `GitHub Secret Scanning (${scanning ? "on" : "off"}) and Push Protection (${pushProt ? "on" : "off"}) are not both enabled.`,
        remediation: "Enable Secret Scanning and Push Protection in GitHub repository Settings -> Code security.",
      };
    }
    return {
      id: "github.security-settings",
      category: "github",
      status: "pass",
      severity: "info",
      message: "GitHub Secret Scanning and Push Protection are enabled.",
    };
  } catch {
    return {
      id: "github.security-settings",
      category: "github",
      status: "warn",
      severity: "warn",
      message: "GitHub API returned unreadable JSON for repository metadata.",
    };
  }
}

async function checkRulesets(repoSlug: string, runner: GhCommandRunner): Promise<CheckResult> {
  const res = await runner(["api", `repos/${repoSlug}/rulesets`]);
  if (res.exitCode !== 0) {
    return {
      id: "github.rulesets",
      category: "github",
      status: "warn",
      severity: "warn",
      message: `Could not query GitHub rulesets for ${repoSlug}: ${res.stderr.trim() || "gh api failed"}.`,
      remediation: "Verify admin/read access and configure Protect main + Protect release tags rulesets.",
    };
  }
  try {
    const rulesets = JSON.parse(res.stdout) as unknown;
    if (!Array.isArray(rulesets) || rulesets.length === 0) {
      return {
        id: "github.rulesets",
        category: "github",
        status: "fail",
        severity: "error",
        message: "No GitHub repository rulesets configured.",
        remediation: "Configure rulesets protecting main (PR-only, linear history, required CI) and immutable v* tags.",
      };
    }
    const active = rulesets.filter(
      (r): r is { enforcement?: string; target?: string } =>
        typeof r === "object" && r !== null && (r as { enforcement?: string }).enforcement === "active",
    );
    const hasBranch = active.some((r) => r.target === "branch");
    const hasTag = active.some((r) => r.target === "tag");
    if (!hasBranch || !hasTag) {
      return {
        id: "github.rulesets",
        category: "github",
        status: "warn",
        severity: "warn",
        message: `Active rulesets found (${String(active.length)}), but missing ${!hasBranch ? "branch" : "tag"} protection.`,
        remediation: "Ensure both a branch ruleset (Protect main) and a tag ruleset (Protect release tags) are active.",
      };
    }
    return {
      id: "github.rulesets",
      category: "github",
      status: "pass",
      severity: "info",
      message: `Active GitHub branch and tag rulesets verified (${String(active.length)} active).`,
    };
  } catch {
    return {
      id: "github.rulesets",
      category: "github",
      status: "warn",
      severity: "warn",
      message: "GitHub API returned unreadable JSON for rulesets.",
    };
  }
}
