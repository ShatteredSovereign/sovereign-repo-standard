import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/cli.js";
import {
  auditRepo,
  buildPrGateWorkflow,
  formatReport,
  RATCHET_FILE_NAME,
  scaffoldRepo,
  writeRatchetBaseline,
} from "../src/index.js";

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "srs-hvr-"));
  tmpDirs.push(d);
  return d;
}

function makeIo(): { io: CliIo; out: () => string; err: () => string } {
  let stdout = "";
  let stderr = "";
  const io: CliIo = {
    stdout: (c) => { stdout += c; },
    stderr: (c) => { stderr += c; },
    isInteractive: false,
    isCi: true,
    version: "0.2.0",
  };
  return { io, out: () => stdout, err: () => stderr };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("hygiene, verification, ratchet, and PR-gate", () => {
  it("flags unannotated swallowed catches and explicit any, while ignoring intent comments and strings", async () => {
    const dir = makeTmpDir();
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "src", "clean.ts"),
      `export function ok(x: unknown): string {
  try {
    return String(x) + " as any : any";
  } catch {
    // Intentionally ignored fallback
  }
  return "";
}
`,
    );
    const cleanRep = await auditRepo(dir);
    expect(cleanRep.checks.find((c) => c.id === "hygiene.swallowed-catch")?.status).toBe("pass");
    expect(cleanRep.checks.find((c) => c.id === "hygiene.no-explicit-any")?.status).toBe("pass");

    fs.writeFileSync(
      path.join(dir, "src", "bad.ts"),
      `export function bad(x: any): number {
  try {
    return (x as any).length;
  } catch (err) {}
  return 0;
}
`,
    );
    const badRep = await auditRepo(dir);
    expect(badRep.checks.find((c) => c.id === "hygiene.swallowed-catch")?.status).toBe("fail");
    expect(badRep.checks.find((c) => c.id === "hygiene.no-explicit-any")?.status).toBe("fail");
  });

  it("enforces per-file coverage floor from coverage-summary.json and coverage-final.json", async () => {
    const dir = makeTmpDir();
    fs.mkdirSync(path.join(dir, "coverage"), { recursive: true });
    const summaryPath = path.join(dir, "coverage", "coverage-summary.json");
    fs.writeFileSync(
      summaryPath,
      JSON.stringify({
        total: { lines: { pct: 90 } },
        [path.join(dir, "src", "low.ts")]: { lines: { pct: 42.5 } },
      }),
    );
    const failRep = await auditRepo(dir);
    expect(failRep.checks.find((c) => c.id === "verification.per-file-coverage")?.status).toBe("fail");
    expect(failRep.metrics?.minFileCoveragePct).toBe(42.5);

    fs.rmSync(summaryPath);
    fs.writeFileSync(
      path.join(dir, "coverage", "coverage-final.json"),
      JSON.stringify({
        [path.join(dir, "src", "mid.ts")]: { s: { "0": 1, "1": 1, "2": 0 } },
      }),
    );
    const warnRep = await auditRepo(dir);
    expect(warnRep.checks.find((c) => c.id === "verification.per-file-coverage")?.status).toBe("warn");
  });

  it("locks metrics with ratchet init and fails when complexity or LOC regresses", async () => {
    const dir = makeTmpDir();
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "src", "app.ts"),
      "export function greet(name: string): string { return name ? 'hi ' + name : 'hi'; }\n",
    );

    const initIo = makeIo();
    expect(await runCli(["ratchet", "init", dir, "--json"], initIo.io)).toBe(0);
    const initJson = JSON.parse(initIo.out()) as { action: string; path: string };
    expect(initJson.action).toBe("created");
    expect(initJson.path).toBe(RATCHET_FILE_NAME);

    // Passing run with unchanged code
    const okRep = await auditRepo(dir);
    expect(okRep.checks.find((c) => c.id === "ratchet.no-regression")?.status).toBe("pass");
    expect(okRep.ratchet?.passed).toBe(true);

    // Regress complexity and explicit any
    fs.writeFileSync(
      path.join(dir, "src", "app.ts"),
      `export function greet(name: any, b: boolean, c: boolean): string {
  if (name) {
    if (b) {
      if (c) return String(name);
    }
  }
  return "hi";
}
`,
    );
    const regRep = await auditRepo(dir);
    expect(regRep.checks.find((c) => c.id === "ratchet.no-regression")?.status).toBe("fail");
    expect(regRep.ratchet?.passed).toBe(false);
    const md = formatReport(regRep, "markdown");
    expect(md).toContain("## Code Ratchet (REGRESSION)");
    expect(md).toContain("REGRESSED");

    // writeRatchetBaseline skips without force and overwrites with force
    expect(regRep.metrics).toBeDefined();
    if (regRep.metrics !== undefined) {
      const skipped = writeRatchetBaseline(dir, regRep.metrics);
      expect(skipped.action).toBe("skipped");
      const overwritten = writeRatchetBaseline(dir, regRep.metrics, { force: true });
      expect(overwritten.action).toBe("overwritten");
    }
  });

  it("supports pr-gate CLI command and init --pr-gate fork-safe workflow", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const prIo = makeIo();
    const code = await runCli(["pr-gate", repoRoot, "--strict"], prIo.io);
    expect(code).toBe(0);
    expect(prIo.out()).toContain("## Architecture & Complexity");
    expect(prIo.out()).toContain("| Hotspot Function |");

    const dir = makeTmpDir();
    const res = scaffoldRepo(dir, { owner: "Acme", name: "demo", prGate: true });
    const wfAction = res.actions.find((a) => a.path === ".github/workflows/pr-gate.yml");
    expect(wfAction?.action).toBe("created");
    const wfText = fs.readFileSync(path.join(dir, ".github", "workflows", "pr-gate.yml"), "utf8");
    expect(wfText).toBe(buildPrGateWorkflow());
    expect(wfText).toContain("contents: read");
    expect(wfText).toContain("pull_request:");
    expect(wfText).not.toContain("pull_request_target");
    expect(wfText).toContain("sovereign-repo-guardrails");
    expect(wfText).toContain("sovereign-repo-standard");
  }, 20_000);

  it("handles ratchet and pr-gate CLI usage errors, dry-run text output, and --json cleanly", async () => {
    const badSub = makeIo();
    expect(await runCli(["ratchet", "unknown"], badSub.io)).toBe(2);
    expect(badSub.err()).toContain("Usage: sovereign-repo-standard ratchet init");

    const missingDir = makeIo();
    expect(await runCli(["pr-gate", "/nonexistent-srs-path-xyz"], missingDir.io)).toBe(2);
    expect(missingDir.err()).toContain("Target path does not exist");

    const dir = makeTmpDir();
    const filePath = path.join(dir, "sample.pdf");
    fs.writeFileSync(filePath, "%PDF-1.4\n");
    const fileTarget = makeIo();
    expect(await runCli(["ratchet", "init", filePath], fileTarget.io)).toBe(2);
    expect(fileTarget.err()).toContain("not a directory");

    const dryIo = makeIo();
    expect(await runCli(["ratchet", "init", dir, "--dry-run"], dryIo.io)).toBe(0);
    expect(dryIo.out()).toContain("(dry-run)");

    const jsonGate = makeIo();
    expect(await runCli(["pr-gate", dir, "--json"], jsonGate.io)).toBe(1);
    const parsed = JSON.parse(jsonGate.out()) as { passed: boolean };
    expect(parsed.passed).toBe(false);
  });
});
