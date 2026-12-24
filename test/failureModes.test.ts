import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditRepo, findFailOpenCatches, findUnsafeGitLsFiles, tokenizeTs } from "../src/index.js";

const tempDirs: string[] = [];

function makeTempRepo(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-fm-"));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("findFailOpenCatches (FM-001 / FM-005)", () => {
  it("flags catch blocks returning empty collections or truthy pass values", () => {
    const src = [
      "export function a() { try { return walk(); } catch { return []; } }",
      "export function b() { try { return read(); } catch { return {}; } }",
      "export function c() { try { return verify(); } catch { return true; } }",
      "export function d() { try { return check(); } catch { return { ok: true }; } }",
      "export function e() { try { return collect(); } catch { return new Set(); } }",
      "export function f() { try { return index(); } catch { return new Map(); } }",
    ].join("\n");
    const lex = tokenizeTs(src);
    const hits = findFailOpenCatches(src, lex.tokens, lex.comments);
    expect(hits).toHaveLength(6);
    expect(hits.map((h) => h.line)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("flags return null when try block invokes subprocess or directory walk", () => {
    const src = [
      'export function runGit() { try { return execFileSync("git", ["status"]); } catch { return null; } }',
      'export function listDir() { try { return readdirSync("."); } catch { return null; } }',
    ].join("\n");
    const lex = tokenizeTs(src);
    const hits = findFailOpenCatches(src, lex.tokens, lex.comments);
    expect(hits).toHaveLength(2);
  });

  it("allows optional JSON.parse / stat null returns, ENOENT rethrows, cleanup, and explicit opt-outs", () => {
    const src = [
      "export function parseOpt(s: string) { try { return JSON.parse(s); } catch { return null; } }",
      'export function statOpt(p: string) { try { return fs.statSync(p); } catch (e: { code?: string }) { if (e.code === "ENOENT") return null; throw e; } }',
      "export function cleanup(p: string) { try { fs.rmSync(p); } catch { /* best effort */ } }",
      "export function optedIn() { try { return load(); } catch { /* intentional-fallback: default empty */ return {}; } }",
      "export function optedAbove() { try { return load(); } // fail-open-ok: non-critical cache",
      "catch { return []; } }",
    ].join("\n");
    const lex = tokenizeTs(src);
    const hits = findFailOpenCatches(src, lex.tokens, lex.comments);
    expect(hits).toHaveLength(0);
  });
});

describe("findUnsafeGitLsFiles (FM-002)", () => {
  it("flags bare git ls-files array and command-string invocations", () => {
    const src = [
      'execFileSync("git", ["ls-files"]);',
      'execFileSync("git", ["ls-files", "-z"]);',
      'execFileSync("git", ["git", "ls-files", "--cached"]);',
      'execSync("git ls-files");',
      'execSync(`git ls-files --cached -z`);',
    ].join("\n");
    const lex = tokenizeTs(src);
    const hits = findUnsafeGitLsFiles(src, lex.tokens, lex.comments);
    expect(hits).toHaveLength(5);
  });

  it("allows --others --exclude-standard, --staged, tracked-only comments, and prose messages", () => {
    const src = [
      'execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);',
      'execFileSync("git", ["ls-files", "--staged", "-z"]);',
      'execSync("git ls-files --cached --others --exclude-standard");',
      'execSync("git ls-files --staged");',
      '// tracked-only: intentionally inspect committed index only',
      'execFileSync("git", ["ls-files", "-z"]);',
      'const err = "git ls-files failed inside work tree";',
      '// git ls-files in a comment is never flagged',
    ].join("\n");
    const lex = tokenizeTs(src);
    const hits = findUnsafeGitLsFiles(src, lex.tokens, lex.comments);
    expect(hits).toHaveLength(0);
  });
});

describe("auditRepo failure-mode checks integration", () => {
  it("fails architecture.fail-open-fallback and verification.git-scope-hygiene on violating src/", async () => {
    const dir = makeTempRepo({
      "src/bad.ts": [
        'import { execFileSync } from "node:child_process";',
        'export function list(): string[] { try { return execFileSync("git", ["ls-files"]).toString().split(","); } catch { return []; } }',
      ].join("\n"),
    });
    const report = await auditRepo(dir, { guardrails: { disabled: true } });
    const failOpen = report.checks.find((c) => c.id === "architecture.fail-open-fallback");
    const gitScope = report.checks.find((c) => c.id === "verification.git-scope-hygiene");
    expect(failOpen?.status).toBe("fail");
    expect(failOpen?.path).toBe("src/bad.ts");
    expect(gitScope?.status).toBe("fail");
    expect(gitScope?.path).toBe("src/bad.ts");
  });

  it("skips source and test failure-mode checks when no src/ or test/ files exist", async () => {
    const dir = makeTempRepo({ "README.md": "# Empty\n" });
    const report = await auditRepo(dir, { guardrails: { disabled: true } });
    expect(report.checks.find((c) => c.id === "architecture.fail-open-fallback")?.status).toBe("skip");
    expect(report.checks.find((c) => c.id === "verification.git-scope-hygiene")?.status).toBe("skip");
    expect(report.checks.find((c) => c.id === "verification.fault-injection-tests")?.status).toBe("skip");
  });

  it("fails verification.fault-injection-tests on happy-path-only, fixture-only, and assertion-only suites", async () => {
    const happyDir = makeTempRepo({
      "test/happy.test.ts": 'import { expect, it } from "vitest"; it("adds", () => { expect(1 + 1).toBe(2); });',
    });
    const fixtureOnlyDir = makeTempRepo({
      "test/fixture.test.ts": 'import { expect, it } from "vitest"; it("mentions malformed", () => { expect("malformed").toBe("malformed"); });',
    });
    const assertOnlyDir = makeTempRepo({
      "test/assert.test.ts": 'import { expect, it } from "vitest"; it("throws", () => { expect(() => { throw new Error("boom"); }).toThrow(); });',
    });

    const [happy, fixtureOnly, assertOnly] = await Promise.all([
      auditRepo(happyDir, { guardrails: { disabled: true } }),
      auditRepo(fixtureOnlyDir, { guardrails: { disabled: true } }),
      auditRepo(assertOnlyDir, { guardrails: { disabled: true } }),
    ]);

    expect(happy.checks.find((c) => c.id === "verification.fault-injection-tests")?.status).toBe("fail");
    expect(fixtureOnly.checks.find((c) => c.id === "verification.fault-injection-tests")?.status).toBe("fail");
    expect(assertOnly.checks.find((c) => c.id === "verification.fault-injection-tests")?.status).toBe("fail");
  });

  it("passes verification.fault-injection-tests when both failure assertions and fault fixtures exist", async () => {
    const dir = makeTempRepo({
      "test/fault.test.ts": [
        'import { expect, it } from "vitest";',
        'it("rejects malformed input", () => {',
        '  expect(() => JSON.parse("{bad")).toThrow();',
        "});",
      ].join("\n"),
    });
    const report = await auditRepo(dir, { guardrails: { disabled: true } });
    expect(report.checks.find((c) => c.id === "verification.fault-injection-tests")?.status).toBe("pass");
  });
});
