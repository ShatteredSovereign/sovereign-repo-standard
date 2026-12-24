/**
 * v0.5.0 composed sovereign-repo-guardrails checks: unit, integration,
 * CLI flag, and hostile/red-team fixtures (secret leaks, invisible-character
 * evasion, waivers, unused exports, vulnerable dependencies, ratchet regressions).
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditRepo } from "../src/index.js";
import type { AuditOptions, CheckResult } from "../src/index.js";
import { guardrailsEntryPoints, runGuardrailsChecks } from "../src/checks/guardrails.js";
import { runCli } from "../src/cli.js";

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** Synthetic GitHub-token-shaped string, assembled so this file holds no literal token. */
const FAKE_GH_TOKEN = "ghp_" + "a1B2c3D4".repeat(4) + "a1B2";

const CLEAN_AUDIT = JSON.stringify({ vulnerabilities: {} });

function cleanRunner(): { stdout: string } {
  return { stdout: CLEAN_AUDIT };
}

function advisoryRunner(severity: string): () => { stdout: string } {
  return () => ({ stdout: JSON.stringify({ vulnerabilities: { "left-pad": { name: "left-pad", severity, isDirect: true, fixAvailable: true } } }) });
}

interface Fixture {
  readonly files?: Readonly<Record<string, string>>;
  readonly git?: boolean;
}

function makeRepo(fixture: Fixture = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-guardrails-"));
  tmpDirs.push(dir);
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "fixture", version: "1.0.0", main: "./dist/index.js" }),
    "package-lock.json": JSON.stringify({ name: "fixture", lockfileVersion: 3, packages: {} }),
    "src/index.ts": "/** Public entry. */\nexport function one(): number {\n  return 1;\n}\n",
    ...fixture.files,
  };
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  if (fixture.git !== false) git(dir, ["init", "-q"]);
  if (fixture.git !== false) git(dir, ["add", "-A"]);
  return dir;
}

function git(dir: string, args: readonly string[]): void {
  execFileSync("git", ["-C", dir, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { stdio: "ignore" });
}

async function guardCheck(dir: string, id: string, guardrails: AuditOptions["guardrails"] = {}): Promise<CheckResult> {
  const report = await auditRepo(dir, { guardrails: { auditRunner: cleanRunner, ...guardrails } });
  const found = report.checks.find((c) => c.id === id);
  if (found === undefined) throw new Error("missing check " + id);
  return found;
}

describe("guardrails composition: clean repositories", () => {
  it("passes all four guardrails checks on the sovereign-repo-standard repository itself under --strict", async () => {
    const root = path.resolve(import.meta.dirname, "..");
    const report = await auditRepo(root, { strict: true });
    const byId = new Map(report.checks.map((c) => [c.id, c]));
    expect(byId.get("guardrails.secrets")?.status).toBe("pass");
    expect(byId.get("guardrails.dead-exports")?.status).toBe("pass");
    expect(byId.get("guardrails.npm-audit")?.status).toBe("pass");
    expect(byId.get("guardrails.ratchet")?.status).toBe("skip");
    expect(report.summary.warnings).toBe(0);
    expect(report.summary.failed).toBe(0);
    expect(report.summary.score).toBe(100);
  }, 20_000);

  it("passes a clean fixture and reports the guardrails source in each message", async () => {
    const dir = makeRepo();
    for (const id of ["guardrails.secrets", "guardrails.dead-exports", "guardrails.npm-audit"]) {
      const c = await guardCheck(dir, id);
      expect(c.status).toBe("pass");
      expect(c.message).toContain("sovereign-repo-guardrails");
    }
  });

  it("treats public entry points (exports, main, bin, src/index.ts) as exempt from unused exports", () => {
    const dir = makeRepo({
      files: {
        "package.json": JSON.stringify({
          name: "f",
          exports: { ".": { import: "./dist/index.js" }, "./cli": ["./dist/cli.js"] },
          bin: { f: "./dist/cli.js" },
        }),
        "src/cli.ts": "export function cliOnly(): void {}\n",
      },
    });
    expect(guardrailsEntryPoints(dir, 1_000_000)).toEqual(["src/cli.ts", "src/index.ts"]);
  });
});

describe("guardrails.secrets", () => {
  it("fails the audit when a tracked file leaks a credential-shaped token, without echoing it", async () => {
    const dir = makeRepo({ files: { "src/config.ts": `export const token = "${FAKE_GH_TOKEN}";\n` } });
    const c = await guardCheck(dir, "guardrails.secrets");
    expect(c.status).toBe("fail");
    expect(c.path).toBe("src/config.ts");
    expect(c.message).toContain("src/config.ts:1");
    expect(c.message).not.toContain(FAKE_GH_TOKEN);
    const report = await auditRepo(dir, { guardrails: { auditRunner: cleanRunner } });
    expect(report.passed).toBe(false);
  });

  it("still catches a token hidden with zero-width characters (guardrails NFKC/format folding)", async () => {
    const hidden = FAKE_GH_TOKEN.slice(0, 8) + "\u200b" + FAKE_GH_TOKEN.slice(8);
    const dir = makeRepo({ files: { "src/hidden.ts": `export const t = "${hidden}";\n` } });
    expect((await guardCheck(dir, "guardrails.secrets")).status).toBe("fail");
  });

  it("honours a guardrails waiver marker on a fixture line", async () => {
    const dir = makeRepo({ files: { "src/fixture.ts": `export const t = "${FAKE_GH_TOKEN}"; // guardrails:allow\n` } });
    expect((await guardCheck(dir, "guardrails.secrets")).status).toBe("pass");
  });

  it("scans files outside git when the target is not a git work tree", async () => {
    const dir = makeRepo({ git: false, files: { "leak.txt": `token=${FAKE_GH_TOKEN}\n` } });
    expect((await guardCheck(dir, "guardrails.secrets")).status).toBe("fail");
  });

  it("--staged scans the index: catches a staged secret and fails cleanly outside a git work tree", async () => {
    const dir = makeRepo();
    fs.writeFileSync(path.join(dir, "staged.ts"), `export const t = "${FAKE_GH_TOKEN}";\n`);
    git(dir, ["add", "staged.ts"]);
    fs.writeFileSync(path.join(dir, "staged.ts"), "export const t = 1;\n");
    expect((await guardCheck(dir, "guardrails.secrets", { staged: true })).status).toBe("fail");
    const nogit = makeRepo({ git: false });
    const c = await guardCheck(nogit, "guardrails.secrets", { staged: true });
    expect(c.status).toBe("fail");
    expect(c.message).toContain("could not run");
  });
});

describe("guardrails.dead-exports", () => {
  it("fails when src/ has an export that nothing uses", async () => {
    const dir = makeRepo({ files: { "src/dead.ts": "export function neverUsed(): number {\n  return 2;\n}\n" } });
    const c = await guardCheck(dir, "guardrails.dead-exports");
    expect(c.status).toBe("fail");
    expect(c.message).toContain("neverUsed");
  });

  it("skips repositories without src/", async () => {
    const dir = makeRepo({ files: { "src/index.ts": "" } });
    fs.rmSync(path.join(dir, "src"), { recursive: true });
    expect((await guardCheck(dir, "guardrails.dead-exports")).status).toBe("skip");
  });
});

describe("guardrails.npm-audit", () => {
  it("fails on high or critical advisories and passes on lower severities", async () => {
    const dir = makeRepo();
    const high = await guardCheck(dir, "guardrails.npm-audit", { auditRunner: advisoryRunner("high") });
    expect(high.status).toBe("fail");
    expect(high.message).toContain("left-pad (high)");
    expect((await guardCheck(dir, "guardrails.npm-audit", { auditRunner: advisoryRunner("critical") })).status).toBe("fail");
    const low = await guardCheck(dir, "guardrails.npm-audit", { auditRunner: advisoryRunner("moderate") });
    expect(low.status).toBe("pass");
    expect(low.message).toContain("1 lower-severity");
  });

  it("warns (never silently passes) when npm audit is unavailable, and skips without a lockfile", async () => {
    const dir = makeRepo();
    const offline = await guardCheck(dir, "guardrails.npm-audit", { auditRunner: () => ({ stdout: "", error: "offline" }) });
    expect(offline.status).toBe("warn");
    const strict = await auditRepo(dir, { strict: true, guardrails: { auditRunner: () => ({ stdout: "", error: "offline" }) } });
    expect(strict.checks.find((c) => c.id === "guardrails.npm-audit")?.status).toBe("warn");
    fs.rmSync(path.join(dir, "package-lock.json"));
    expect((await guardCheck(dir, "guardrails.npm-audit")).status).toBe("skip");
  });
});

describe("guardrails.ratchet", () => {
  const baseline = (counts: Record<string, number>): string => JSON.stringify(counts);

  it("passes when smells hold, fails on regression, and fails on a malformed baseline", async () => {
    const dir = makeRepo({ files: { "src/smell.ts": "export function f(): void {\n  try {\n    one();\n  } catch {}\n}\nimport { one } from './index.js';\n" } });
    const file = path.join(dir, ".guardrails-baseline.json");
    fs.writeFileSync(file, baseline({ emptyCatch: 5, requireInFunction: 0, longFunction: 0, dangerousCall: 0 }));
    expect((await guardCheck(dir, "guardrails.ratchet")).status).toBe("pass");
    fs.writeFileSync(file, baseline({ emptyCatch: 0, requireInFunction: 0, longFunction: 0, dangerousCall: 0 }));
    const regressed = await guardCheck(dir, "guardrails.ratchet");
    expect(regressed.status).toBe("fail");
    expect(regressed.message).toContain("emptyCatch 0 -> 1");
    fs.writeFileSync(file, "{not json");
    expect((await guardCheck(dir, "guardrails.ratchet")).status).toBe("fail");
  });
});

describe("guardrails flags and CLI", () => {
  it("--no-guardrails reports every guardrails check as skipped", async () => {
    const dir = makeRepo({ files: { "src/config.ts": `export const token = "${FAKE_GH_TOKEN}";\n` } });
    const results = runGuardrailsChecks(dir, 1_000_000, { disabled: true });
    expect(results.map((r) => r.status)).toEqual(["skip", "skip", "skip", "skip"]);
    const report = await auditRepo(dir, { guardrails: { disabled: true } });
    expect(report.checks.filter((c) => c.id.startsWith("guardrails.")).every((c) => c.status === "skip")).toBe(true);
  });

  it("CLI audit and pr-gate honour --no-guardrails and list the new flags in --help", async () => {
    const dir = makeRepo({ files: { "src/config.ts": `export const token = "${FAKE_GH_TOKEN}";\n` } });
    const run = async (args: string[]): Promise<{ code: number; out: string }> => {
      let out = "";
      const code = await runCli(args, { stdout: (c) => (out += c), stderr: () => undefined, isInteractive: false, isCi: true });
      return { code, out };
    };
    const withGuard = await run(["audit", dir, "--json"]);
    expect(withGuard.code).toBe(1);
    expect(withGuard.out).toContain('"guardrails.secrets"');
    const without = await run(["audit", dir, "--json", "--no-guardrails"]);
    expect(without.out).toContain("Guardrails checks disabled with --no-guardrails.");
    const gate = await run(["pr-gate", dir, "--json", "--no-guardrails"]);
    expect(gate.out).toContain("Guardrails checks disabled with --no-guardrails.");
    const help = await run(["--help"]);
    expect(help.out).toContain("--no-guardrails");
    expect(help.out).toContain("--staged");
  });
});

describe("guardrails stress", () => {
  it("scans a large repository with many files in bounded time", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 400; i += 1) files[`docs/page-${String(i)}.md`] = ("lorem ipsum ".repeat(200) + "\n").repeat(5);
    const dir = makeRepo({ files });
    const started = performance.now();
    const c = await guardCheck(dir, "guardrails.secrets");
    const elapsed = performance.now() - started;
    expect(c.status).toBe("pass");
    expect(elapsed).toBeLessThan(20_000);
  });
});

describe("guardrails 0.4.1 fail-closed compatibility", () => {
  it("fails guardrails.secrets and verification.scan-completeness when a tracked file is too large to scan", async () => {
    const dir = makeRepo({ files: { "big.txt": "a".repeat(5_000_001) } });
    const secrets = await guardCheck(dir, "guardrails.secrets");
    expect(secrets.status).toBe("fail");
    expect(secrets.message).toContain("incomplete");
    expect(secrets.message).toContain("too-large");
    const completeness = await guardCheck(dir, "verification.scan-completeness");
    expect(completeness.status).toBe("fail");
    expect(completeness.message).toContain("oversized");
  });

  // Windows does not enforce POSIX mode bits, so chmod 000 leaves the file readable there.
  it.skipIf(process.platform === "win32")("fails guardrails.secrets when a tracked file is unreadable", async () => {
    const dir = makeRepo({ files: { "locked.txt": "nothing secret\n" } });
    const locked = path.join(dir, "locked.txt");
    fs.chmodSync(locked, 0o000);
    try {
      const secrets = await guardCheck(dir, "guardrails.secrets");
      if (process.getuid?.() === 0) return; // root reads mode-000 files, so the skip cannot be provoked.
      expect(secrets.status).toBe("fail");
      expect(secrets.message).toContain("unreadable");
    } finally {
      fs.chmodSync(locked, 0o644);
    }
  });

  it("fails guardrails.dead-exports instead of skipping when a tracked source file is missing from the walk", async () => {
    const dir = makeRepo({ files: { "src/gone.ts": "export function gone(): number {\n  return 3;\n}\n" } });
    fs.rmSync(path.join(dir, "src/gone.ts"));
    const c = await guardCheck(dir, "guardrails.dead-exports");
    expect(c.status).toBe("fail");
    expect(c.message).toContain("could not complete");
  });

  it("fails guardrails.ratchet when a tracked source file is missing from the walk", async () => {
    const dir = makeRepo({ files: { "src/gone.ts": "export function gone(): number {\n  return 3;\n}\n" } });
    fs.writeFileSync(
      path.join(dir, ".guardrails-baseline.json"),
      JSON.stringify({ emptyCatch: 0, requireInFunction: 0, longFunction: 0, dangerousCall: 0 }),
    );
    fs.rmSync(path.join(dir, "src/gone.ts"));
    const c = await guardCheck(dir, "guardrails.ratchet");
    expect(c.status).toBe("fail");
  });
});
