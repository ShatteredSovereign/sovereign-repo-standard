import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditRepo,
  buildSarifLog,
  formatReport,
  formatSarif,
  listChangedFilesSinceBase,
  normalizeSarifUri,
  SARIF_SCHEMA_URI,
  validateGitRef,
} from "../src/index.js";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/cli.js";
import type { AuditReport } from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIo(): { readonly io: CliIo; readonly out: () => string; readonly err: () => string } {
  let stdout = "";
  let stderr = "";
  return {
    io: {
      stdout: (chunk) => { stdout += chunk; },
      stderr: (chunk) => { stderr += chunk; },
      isInteractive: false,
      isCi: true,
    },
    out: () => stdout,
    err: () => stderr,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SARIF 2.1.0 output (--format sarif and --sarif <path>)", () => {
  const sampleReport: AuditReport = {
    schemaVersion: "1.0.0",
    toolVersion: "0.7.0",
    targetName: "sample-repo",
    strict: true,
    passed: false,
    summary: { total: 4, passed: 1, failed: 1, warnings: 1, skipped: 1, score: 33 },
    checks: [
      {
        id: "docs.readme",
        category: "docs",
        status: "pass",
        severity: "info",
        path: "README.md",
        message: "README.md exists.",
      },
      {
        id: "security.shell-injection",
        category: "security",
        status: "fail",
        severity: "error",
        path: "./src\\exec.ts:42",
        message: "Dynamic execSync call at src/exec.ts:42.",
        remediation: "Use execFileSync with shell: false.",
      },
      {
        id: "architecture.file-loc",
        category: "architecture",
        status: "warn",
        severity: "warn",
        path: "src/big.ts",
        message: "File exceeds 300 LOC at src/big.ts:15.",
        remediation: "Split into smaller modules.",
      },
      {
        id: "guardrails.npm-audit",
        category: "supply-chain",
        status: "skip",
        severity: "info",
        message: "Skipped offline.",
      },
    ],
  };

  it("emits valid SARIF 2.1.0 schema with normalized URIs and line numbers", () => {
    const log = buildSarifLog(sampleReport);
    expect(log.$schema).toBe(SARIF_SCHEMA_URI);
    expect(log.version).toBe("2.1.0");
    expect(log.runs).toHaveLength(1);

    const run = log.runs[0];
    expect(run.tool.driver.name).toBe("sovereign-repo-standard");
    expect(run.tool.driver.version).toBe("0.7.0");
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual([
      "architecture.file-loc",
      "docs.readme",
      "guardrails.npm-audit",
      "security.shell-injection",
    ]);

    expect(run.results).toHaveLength(2);
    const errRes = run.results.find((r) => r.ruleId === "security.shell-injection");
    expect(errRes?.level).toBe("error");
    expect(errRes?.message.text).toContain("Remediation: Use execFileSync with shell: false.");
    expect(errRes?.locations?.[0]?.physicalLocation.artifactLocation.uri).toBe("src/exec.ts");
    expect(errRes?.locations?.[0]?.physicalLocation.region?.startLine).toBe(42);

    const warnRes = run.results.find((r) => r.ruleId === "architecture.file-loc");
    expect(warnRes?.level).toBe("warning");
    expect(warnRes?.locations?.[0]?.physicalLocation.artifactLocation.uri).toBe("src/big.ts");
    expect(warnRes?.locations?.[0]?.physicalLocation.region?.startLine).toBe(15);

    const raw = formatSarif(sampleReport);
    expect(formatReport(sampleReport, "sarif")).toBe(raw);
    expect(() => JSON.parse(raw)).not.toThrow();
  });

  it("rejects traversal URIs in normalizeSarifUri", () => {
    expect(normalizeSarifUri("../etc/passwd")).toBeNull();
    expect(normalizeSarifUri("C:\\Windows\\system32")).toBeNull();
    expect(normalizeSarifUri("./src\\foo\\bar.ts")).toBe("src/foo/bar.ts");
    expect(normalizeSarifUri("")).toBeNull();
  });

  it("writes SARIF atomically via CLI --sarif <path> and supports --format sarif", async () => {
    const dir = makeTempDir("srs-sarif-cli-");
    const sarifOut = path.join(dir, "reports", "audit.sarif");
    fs.writeFileSync(path.join(dir, "README.md"), "# Test\n");

    const { io, out, err } = makeIo();
    const code = await runCli(["audit", dir, "--format", "sarif", "--sarif", sarifOut, "--offline", "--no-guardrails"], io);
    expect([0, 1]).toContain(code);
    expect(err()).toBe("");
    const parsedStdout = JSON.parse(out()) as { version: string; runs: unknown[] };
    expect(parsedStdout.version).toBe("2.1.0");
    expect(fs.existsSync(sarifOut)).toBe(true);
    const parsedFile = JSON.parse(fs.readFileSync(sarifOut, "utf8")) as { version: string };
    expect(parsedFile.version).toBe("2.1.0");
  });
});

describe("--base <ref> PR diff mode and ref injection safety", () => {
  it("accepts valid git refs and rejects option injection / shell metacharacters", () => {
    for (const good of ["main", "origin/main", "HEAD~1", "v0.6.4", "feat/sarif-diff"]) {
      expect(validateGitRef(good)).toBe(good);
    }
    const badRefs = [
      "",
      "   ",
      "--upload-pack=evil",
      "-n",
      "main;rm -rf /",
      "main$(whoami)",
      "main`id`",
      "main|cat",
      "main..other",
      "HEAD@{0}",
      "refs/heads/foo.lock",
      "/leading/slash",
      "trailing/slash/",
      "bad ref with spaces",
    ];
    for (const bad of badRefs) {
      expect(() => validateGitRef(bad)).toThrow(/Invalid --base ref/);
    }
  });

  it("fails closed when gitDiffRunner reports an error", () => {
    expect(() =>
      listChangedFilesSinceBase("/tmp", "main", () => ({ files: [], error: "unknown revision" })),
    ).toThrow(/Failed to resolve --base "main" diff/);
  });

  it("scopes file-level checks to changed files in a real git repo with --base", async () => {
    const dir = makeTempDir("srs-git-diff-");
    const runGit = (args: string[]): void => {
      execFileSync("git", args, { cwd: dir, shell: false, stdio: "ignore" });
    };
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.email", "test@example.com"]);
    runGit(["config", "user.name", "Test"]);

    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    // Legacy file on main with an intentional floating promise
    fs.writeFileSync(
      path.join(dir, "src/legacy.ts"),
      "async function job(): Promise<void> {}\nexport function runLegacy(): void { job(); }\n",
    );
    fs.writeFileSync(path.join(dir, "README.md"), "# Demo\n");
    runGit(["add", "src/legacy.ts", "README.md"]);
    runGit(["commit", "-m", "initial"]);

    // Feature branch touches only src/clean.ts
    runGit(["checkout", "-b", "feat/clean"]);
    fs.writeFileSync(
      path.join(dir, "src/clean.ts"),
      "export function add(a: number, b: number): number { return a + b; }\n",
    );
    runGit(["add", "src/clean.ts"]);
    runGit(["commit", "-m", "add clean helper"]);

    const scoped = await auditRepo(dir, {
      baseRef: "main",
      offline: true,
      guardrails: { disabled: true },
    });
    expect(scoped.baseRef).toBe("main");
    expect(scoped.changedFiles).toEqual(["src/clean.ts"]);
    expect(scoped.metrics?.filesAnalyzed).toBe(1);
    const fpCheck = scoped.checks.find((c) => c.id === "types.floating-promises");
    expect(fpCheck?.status).toBe("pass");

    // Full audit (no --base) catches the floating promise in src/legacy.ts
    const full = await auditRepo(dir, {
      offline: true,
      guardrails: { disabled: true },
    });
    const fullFp = full.checks.find((c) => c.id === "types.floating-promises");
    expect(fullFp?.status).toBe("fail");
    expect(fullFp?.path).toContain("src/legacy.ts");
  });

  it("returns exit code 2 from CLI on injected --base ref or --offline + --github", async () => {
    const dir = makeTempDir("srs-cli-flags-");
    const badBase = makeIo();
    const code1 = await runCli(["audit", dir, "--base", "-n", "--offline"], badBase.io);
    expect(code1).toBe(2);
    expect(badBase.err()).toContain("Invalid --base ref");

    const prBadBase = makeIo();
    const code2 = await runCli(["pr-gate", dir, "--base", "main;id", "--offline"], prBadBase.io);
    expect(code2).toBe(2);
    expect(prBadBase.err()).toContain("Invalid --base ref");

    const offlineGh = makeIo();
    const code3 = await runCli(["audit", dir, "--offline", "--github"], offlineGh.io);
    expect(code3).toBe(2);
    expect(offlineGh.err()).toContain("Cannot combine --offline with --github");
  });
});

describe("--offline zero-network guarantee", () => {
  it("skips guardrails.npm-audit without invoking auditRunner when offline is true", async () => {
    const dir = makeTempDir("srs-offline-");
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", version: "1.0.0" }));
    fs.writeFileSync(path.join(dir, "package-lock.json"), JSON.stringify({ name: "demo", lockfileVersion: 3 }));
    let runnerCalled = false;

    const report = await auditRepo(dir, {
      offline: true,
      guardrails: {
        auditRunner: () => {
          runnerCalled = true;
          return { stdout: "{}" };
        },
      },
    });
    expect(runnerCalled).toBe(false);
    const npmAudit = report.checks.find((c) => c.id === "guardrails.npm-audit");
    expect(npmAudit?.status).toBe("skip");
    expect(npmAudit?.message).toContain("--offline");
  });
});
