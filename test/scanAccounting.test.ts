/**
 * Tests for authoritative file-count reconciliation and fail-closed scan
 * completeness (partial-scan, truncation, git mismatch, unreadable files).
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditRepo,
  evaluateScanCompleteness,
  listGitTrackedFiles,
  formatPrGateMarkdown,
  formatReport,
  reconcileScanAccounting,
  scanRepoSecurity,
} from "../src/index.js";
import type { CheckResult } from "../src/index.js";
import { listRepoFilesSafe } from "../src/fsSafe.js";

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.chmodSync(dir, 0o755);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeGitFixture(fileCount: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-scan-acct-"));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "scan-fixture", version: "1.0.0", main: "./dist/index.js" }),
  );
  for (let i = 0; i < fileCount; i += 1) {
    fs.writeFileSync(
      path.join(dir, "src", `mod${String(i).padStart(2, "0")}.ts`),
      `export function fn${String(i)}(): number { return ${String(i)}; }\n`,
    );
  }
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });
  return dir;
}

function findCheck(checks: readonly CheckResult[], id: string): CheckResult {
  const hit = checks.find((c) => c.id === id);
  if (hit === undefined) throw new Error(`Missing check ${id}`);
  return hit;
}

describe("scan completeness and file-count reconciliation", () => {
  it("reconciles every tracked git file and prints accounting in text and markdown reports", async () => {
    const dir = makeGitFixture(5);
    const report = await auditRepo(dir, { guardrails: { disabled: true } });
    const check = findCheck(report.checks, "verification.scan-completeness");

    expect(check.status).toBe("pass");
    expect(report.scanAccounting?.authority).toBe("git");
    expect(report.scanAccounting?.complete).toBe(true);
    expect(report.scanAccounting?.walkedFiles).toBe(report.scanAccounting?.authoritativeTotal);
    expect(report.scanAccounting?.architecture.checked).toBe(5);
    expect(report.scanAccounting?.architecture.candidates).toBe(5);

    const text = formatReport(report, "text");
    const md = formatPrGateMarkdown(report);
    expect(text).toContain("Files:");
    expect(text).toContain("src 5/5");
    expect(md).toContain("- **Files:**");
    expect(md).toContain("src 5/5");
  });

  it("fails closed when maxScanFiles truncates the walk (partial scan: 3 of 10 files)", async () => {
    const dir = makeGitFixture(10);
    const report = await auditRepo(dir, {
      maxScanFiles: 3,
      guardrails: { disabled: true },
    });
    const check = findCheck(report.checks, "verification.scan-completeness");

    expect(check.status).toBe("fail");
    expect(report.passed).toBe(false);
    expect(report.scanAccounting?.complete).toBe(false);
    expect(report.scanAccounting?.walkTruncated).toBe(true);
    expect(report.scanAccounting?.walkedFiles).toBe(3);
    expect(report.scanAccounting?.missingFromWalk.length).toBeGreaterThan(0);
    expect(report.scanAccounting?.authoritativeTotal).toBe(11);
    expect(check.message).toContain("Incomplete scan");
  });

  it("fails closed when git ls-files reports tracked files missing from the walk", async () => {
    const dir = makeGitFixture(4);
    const missingExtra = Array.from({ length: 6 }, (_, i) => `src/extra${String(i)}.ts`);
    for (const rel of missingExtra) {
      fs.writeFileSync(path.join(dir, rel), "export const x = 1;\n");
    }
    const listing = listRepoFilesSafe(dir, ".", { maxFiles: 3 });
    const accounting = reconcileScanAccounting({
      rootDir: dir,
      listing,
      architecture: { candidates: 2, checked: 2, unreadable: [], truncated: [] },
      security: { candidates: 3, checked: 3, skippedIgnored: 0, unreadable: [], truncated: [] },
      gitFilesRunner: () => ({
        isGitRepo: true,
        files: ["package.json", "src/mod00.ts", "src/mod01.ts", "src/mod02.ts", "src/mod03.ts", ...missingExtra],
      }),
    });
    const check = evaluateScanCompleteness(accounting);

    expect(accounting.complete).toBe(false);
    expect(accounting.missingFromWalk.length).toBe(8);
    expect(accounting.authoritativeTotal).toBe(11);
    expect(check.status).toBe("fail");
    expect(check.message).toContain("missing from walk");
  });

  it("fails closed when git ls-files fails (e.g., ENOBUFS) inside a git work tree", async () => {
    const dir = makeGitFixture(2);
    const report = await auditRepo(dir, {
      guardrails: { disabled: true },
      gitFilesRunner: () => ({ isGitRepo: true, files: [], error: "spawnSync git ENOBUFS" }),
    });
    const check = findCheck(report.checks, "verification.scan-completeness");

    expect(check.status).toBe("fail");
    expect(report.passed).toBe(false);
    expect(report.scanAccounting?.gitError).toContain("ENOBUFS");
    expect(check.message).toContain("git ls-files failed");
  });

  it("fails closed when maxDepth truncates nested directories", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-depth-"));
    tmpDirs.push(dir);
    const deep = path.join(dir, "a", "b", "c", "d");
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(deep, "hidden.ts"), "export const x = 1;\n");

    const listing = listRepoFilesSafe(dir, ".", { maxDepth: 2 });
    expect(listing.truncated).toBe(true);
    expect(listing.skippedDepth).toBeGreaterThan(0);

    const accounting = reconcileScanAccounting({
      rootDir: dir,
      listing,
      architecture: { candidates: 0, checked: 0, unreadable: [], truncated: [] },
      security: { candidates: 0, checked: 0, skippedIgnored: 0, unreadable: [], truncated: [] },
      gitFilesRunner: () => ({ isGitRepo: false, files: [] }),
    });
    const check = evaluateScanCompleteness(accounting);
    expect(check.status).toBe("fail");
    expect(check.message).toContain("exceeded maxDepth");
  });

  it("fails closed when a source or security file is truncated by maxFileBytes", async () => {
    const dir = makeGitFixture(2);
    fs.writeFileSync(path.join(dir, "src", "big.ts"), "export const s = \"" + "a".repeat(500) + "\";\n");
    const sec = scanRepoSecurity(dir, ["src/big.ts"], { maxFileBytes: 64 });
    expect(sec.truncatedFiles).toEqual(["src/big.ts"]);
    expect(sec.safe).toBe(false);

    const report = await auditRepo(dir, {
      maxFileBytes: 64,
      guardrails: { disabled: true },
    });
    const check = findCheck(report.checks, "verification.scan-completeness");
    expect(check.status).toBe("fail");
    expect(report.scanAccounting?.architecture.truncated).toContain("src/big.ts");
    expect(report.scanAccounting?.security.truncated).toContain("src/big.ts");
  });

  it("does not false-positive on a tracked file deleted in the working tree or under IGNORED_DIRS", () => {
    const dir = makeGitFixture(2);
    fs.unlinkSync(path.join(dir, "src", "mod01.ts"));
    const listing = listRepoFilesSafe(dir, ".");
    const accounting = reconcileScanAccounting({
      rootDir: dir,
      listing,
      architecture: { candidates: 1, checked: 1, unreadable: [], truncated: [] },
      security: { candidates: 2, checked: 2, skippedIgnored: 0, unreadable: [], truncated: [] },
      gitFilesRunner: () => ({
        isGitRepo: true,
        files: ["package.json", "src/mod00.ts", "src/mod01.ts", "dist/ignored.js"],
      }),
    });
    expect(accounting.missingFromWalk).toEqual([]);
    expect(accounting.complete).toBe(true);
  });

  it("fails closed when guardrails secret scan skips unreadable or oversized files", () => {
    const dir = makeGitFixture(1);
    const listing = listRepoFilesSafe(dir, ".");
    const accounting = reconcileScanAccounting({
      rootDir: dir,
      listing,
      architecture: { candidates: 1, checked: 1, unreadable: [], truncated: [] },
      security: { candidates: 2, checked: 2, skippedIgnored: 0, unreadable: [], truncated: [] },
      guardrailsSecrets: {
        total: 10,
        checked: 8,
        skipped: 2,
        skippedByReason: { binary: 1, oversized: 1, unreadable: 0 },
      },
    });
    const check = evaluateScanCompleteness(accounting);
    expect(accounting.complete).toBe(false);
    expect(check.status).toBe("fail");
    expect(check.message).toContain("oversized");
  });

  it("reports binary skips cleanly in guardrails.secrets without false-failing", async () => {
    const dir = makeGitFixture(1);
    fs.writeFileSync(path.join(dir, "logo.bin"), Buffer.from([0x00, 0x01, 0x02, 0x03]));
    execFileSync("git", ["add", "logo.bin"], { cwd: dir });
    execFileSync("git", ["commit", "-q", "-m", "add binary"], { cwd: dir });

    const report = await auditRepo(dir, {
      guardrails: { auditRunner: () => ({ stdout: JSON.stringify({ vulnerabilities: {} }) }) },
    });
    const secrets = findCheck(report.checks, "guardrails.secrets");
    const completeness = findCheck(report.checks, "verification.scan-completeness");
    expect(secrets.status).toBe("pass");
    expect(secrets.message).toContain("1 skipped (1 binary)");
    expect(completeness.status).toBe("pass");
    expect(report.scanAccounting?.guardrailsSecrets?.skipped).toBe(1);
  });
});

describe("git authority includes untracked non-ignored files", () => {
  it("lists untracked non-gitignored files once, excludes gitignored files, and fails completeness when an untracked file is missing from the walk", () => {
    const dir = makeGitFixture(2);
    fs.writeFileSync(path.join(dir, ".gitignore"), "ignored/\n");
    execFileSync("git", ["add", ".gitignore"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "src", "agent-new.ts"), "export const fresh = 1;\n");
    fs.mkdirSync(path.join(dir, "ignored"));
    fs.writeFileSync(path.join(dir, "ignored", "skip.ts"), "export const skip = 1;\n");

    const listed = listGitTrackedFiles(dir);
    expect(listed.isGitRepo).toBe(true);
    expect(listed.error).toBeUndefined();
    expect(listed.files).toContain("src/agent-new.ts");
    expect(listed.files).toContain("src/mod00.ts");
    expect(listed.files).not.toContain("ignored/skip.ts");
    expect(new Set(listed.files).size).toBe(listed.files.length);

    const full = listRepoFilesSafe(dir, ".");
    const withoutNew = { ...full, files: full.files.filter((f) => f !== "src/agent-new.ts") };
    const accounting = reconcileScanAccounting({
      rootDir: dir,
      listing: withoutNew,
      architecture: { candidates: 2, checked: 2, unreadable: [], truncated: [] },
      security: { candidates: 2, checked: 2, skippedIgnored: 0, unreadable: [], truncated: [] },
    });
    const check = evaluateScanCompleteness(accounting);
    expect(accounting.missingFromWalk).toEqual(["src/agent-new.ts"]);
    expect(check.status).toBe("fail");
    expect(check.message).toContain("git-listed file(s) missing from walk");

    const complete = reconcileScanAccounting({
      rootDir: dir,
      listing: full,
      architecture: { candidates: 3, checked: 3, unreadable: [], truncated: [] },
      security: { candidates: 3, checked: 3, skippedIgnored: 0, unreadable: [], truncated: [] },
    });
    expect(complete.missingFromWalk).toEqual([]);
  });
});
