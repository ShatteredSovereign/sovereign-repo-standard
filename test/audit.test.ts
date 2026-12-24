import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditRepo, formatReport, scaffoldRepo } from "../src/index.js";

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "srs-audit-"));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("auditRepo (unit & integration)", () => {
  it("passes self-audit of sovereign-repo-standard with 0 failures", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const report = await auditRepo(repoRoot, { strict: true });
    expect(report.passed).toBe(true);
    expect(report.summary.failed).toBe(0);
    expect(report.summary.warnings).toBe(0);
    expect(report.summary.score).toBe(100);
  }, 20_000);

  it("fails an empty directory with clear doc, package, workflow, and test findings", async () => {
    const dir = makeTmpDir();
    const report = await auditRepo(dir);
    expect(report.passed).toBe(false);
    expect(report.summary.failed).toBeGreaterThanOrEqual(5);
    const ids = report.checks.map((c) => c.id);
    expect(ids).toContain("docs.readme-md");
    expect(ids).toContain("docs.security-md");
    expect(ids).toContain("package.exists");
    expect(ids).toContain("workflows.present");
    expect(ids).toContain("repro.tests-and-benchmarks");
  });

  it("detects postinstall scripts, missing engines/files, floating actions, and missing OIDC", async () => {
    const dir = makeTmpDir();
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "bad-pkg",
        version: "0.1.0",
        description: "Test",
        license: "MIT",
        scripts: { postinstall: "echo spam", build: "tsc", test: "vitest" },
      }),
    );
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "ci.yml"),
      "name: CI\non: push\njobs:\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@main\n      - run: npm install\n",
    );
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "release.yml"),
      "name: Rel\non: push\njobs:\n  p:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm publish\n",
    );

    const report = await auditRepo(dir);
    const byId = new Map(report.checks.map((c) => [c.id, c]));
    expect(byId.get("package.no-postinstall")?.status).toBe("fail");
    expect(byId.get("package.engines")?.status).toBe("fail");
    expect(byId.get("package.files-allowlist")?.status).toBe("fail");
    expect(byId.get("workflows.permissions")?.status).toBe("fail");
    expect(byId.get("workflows.pinned-actions")?.status).toBe("fail");
    expect(byId.get("workflows.npm-ci")?.status).toBe("fail");
    expect(byId.get("workflows.release-oidc")?.status).toBe("fail");
  });

  it("evaluates optional --github checks via injectable ghRunner", async () => {
    const dir = makeTmpDir();
    scaffoldRepo(dir, { owner: "ShatteredSovereign", name: "demo-repo" });
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "demo-repo",
        version: "1.0.0",
        description: "Demo",
        license: "MIT",
        engines: { node: ">=22.12.0" },
        files: ["dist"],
        exports: { ".": "./dist/index.js" },
        scripts: { build: "tsc", lint: "eslint . --max-warnings 0", test: "vitest run", "test:coverage": "vitest run --coverage", smoke: "node scripts/smoke.mjs", verify: "npm test" },
        repository: { type: "git", url: "https://github.com/ShatteredSovereign/demo-repo.git" },
      }),
    );
    fs.writeFileSync(path.join(dir, "README.md"), "# Demo\n\n## Install\n\nInstall via npm.\n\n## Usage\n\nRun it cleanly with documented limits.\n");
    fs.mkdirSync(path.join(dir, "test"), { recursive: true });
    fs.writeFileSync(path.join(dir, "test", "unit.stress.test.ts"), "export {};\n");
    fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true } }));
    fs.writeFileSync(path.join(dir, "test", "redteam.test.ts"), 'it("rejects malformed input", () => { expect(() => JSON.parse("{")).toThrow(); });\n');
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(dir, "scripts", "benchmark.mjs"), "console.log('10 ms, 0 crashes');\n");
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(dir, "docs", "BENCHMARK.md"), "# Benchmark\n\n| Scenario | ms |\n| --- | --- |\n| Synthetic | 12.4 ms (0 crashes) |\n");

    const report = await auditRepo(dir, {
      github: true,
      ghRunner: async (args) => {
        if (args[1]?.endsWith("/rulesets")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              { enforcement: "active", target: "branch" },
              { enforcement: "active", target: "tag" },
            ]),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            security_and_analysis: {
              secret_scanning: { status: "enabled" },
              secret_scanning_push_protection: { status: "enabled" },
            },
          }),
          stderr: "",
        };
      },
    });

    expect(report.passed).toBe(true);
    const ghChecks = report.checks.filter((c) => c.category === "github");
    expect(ghChecks).toHaveLength(2);
    expect(ghChecks.every((c) => c.status === "pass")).toBe(true);
  });

  it("formats reports deterministically in text, json, and markdown", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const r1 = await auditRepo(repoRoot);
    const r2 = await auditRepo(repoRoot);
    expect(formatReport(r1, "json")).toBe(formatReport(r2, "json"));
    expect(formatReport(r1, "text")).toContain("[PASS]");
    expect(formatReport(r1, "markdown")).toContain("| Status | Check | Path | Message |");
  }, 20_000);
  it("handles github error, missing rulesets, partial rulesets, and disabled security settings", async () => {
    const dir = makeTmpDir();
    // 1. Invalid / missing slug
    const noSlug = await auditRepo(dir, { github: true, repoSlug: "invalid slug" });
    expect(noSlug.checks.find((c) => c.id === "github.repo-slug")?.status).toBe("fail");

    // 2. gh CLI failures -> warn
    const ghFail = await auditRepo(dir, {
      github: true,
      repoSlug: "Acme/repo",
      ghRunner: async () => ({ exitCode: 1, stdout: "", stderr: "not logged in" }),
    });
    expect(ghFail.checks.find((c) => c.id === "github.security-settings")?.status).toBe("warn");
    expect(ghFail.checks.find((c) => c.id === "github.rulesets")?.status).toBe("warn");

    // 3. Disabled secret scanning + empty rulesets -> fail
    const disabled = await auditRepo(dir, {
      github: true,
      repoSlug: "Acme/repo",
      ghRunner: async (args) =>
        args[1]?.endsWith("/rulesets")
          ? { exitCode: 0, stdout: "[]", stderr: "" }
          : {
              exitCode: 0,
              stdout: JSON.stringify({ security_and_analysis: { secret_scanning: { status: "disabled" } } }),
              stderr: "",
            },
    });
    expect(disabled.checks.find((c) => c.id === "github.security-settings")?.status).toBe("fail");
    expect(disabled.checks.find((c) => c.id === "github.rulesets")?.status).toBe("fail");

    // 4. Branch-only ruleset -> warn
    const partial = await auditRepo(dir, {
      github: true,
      repoSlug: "Acme/repo",
      ghRunner: async (args) =>
        args[1]?.endsWith("/rulesets")
          ? { exitCode: 0, stdout: JSON.stringify([{ enforcement: "active", target: "branch" }]), stderr: "" }
          : { exitCode: 0, stdout: "not json", stderr: "" },
    });
    expect(partial.checks.find((c) => c.id === "github.rulesets")?.status).toBe("warn");
    expect(partial.checks.find((c) => c.id === "github.security-settings")?.status).toBe("warn");
  });

  it("flags leaked tokens in workflows and legacy NPM_TOKEN alongside OIDC", async () => {
    const dir = makeTmpDir();
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "release.yml"),
      [
        "name: Release",
        "on: push",
        "permissions:",
        "  contents: read",
        "  id-token: write",
        "jobs:",
        "  pub:",
        "    runs-on: ubuntu-latest",
        "    env:",
        "      NODE_AUTH_TOKEN: npm_abcdefghijklmnopqrstuvwxyz1234",
        "    steps:",
        "      - uses: actions/checkout@v4",
        "      - run: npm ci && npm publish",
      ].join("\n"),
    );
    const report = await auditRepo(dir);
    expect(report.checks.find((c) => c.id === "workflows.release-oidc")?.status).toBe("warn");
    expect(report.checks.find((c) => c.id === "workflows.no-leaked-secrets")?.status).toBe("fail");
  });

});
