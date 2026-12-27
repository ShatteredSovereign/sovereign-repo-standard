import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it } from "vitest";
import { auditRepo, scaffoldRepo } from "../src/index.js";

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "srs-stress-"));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("stress tests (large repos, huge malformed files, concurrency)", () => {
  // Builds the large stress fixture with fileCount source modules spread over 25 packages.
  function makeBigRepo(fileCount: number): string {
    const dir = makeTmpDir();
    scaffoldRepo(dir, { owner: "StressOrg", name: "big-repo" });
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "big-repo",
        version: "1.0.0",
        description: "Large stress fixture",
        license: "MIT",
        engines: { node: ">=22.12.0" },
        files: ["dist"],
        exports: { ".": "./dist/index.js" },
        scripts: { build: "tsc", lint: "eslint . --max-warnings 0", test: "vitest run", "test:coverage": "vitest run --coverage", smoke: "node scripts/smoke.mjs", verify: "npm test" },
        repository: "StressOrg/big-repo",
      }),
    );
    fs.writeFileSync(path.join(dir, "README.md"), "# Big Repo\n\n## Install\n\nRun npm i.\n\n## Usage\n\nLarge synthetic stress fixture.\n");
    fs.mkdirSync(path.join(dir, "test"), { recursive: true });
    fs.writeFileSync(path.join(dir, "test", "scale.stress.test.ts"), "export {};\n");
    fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true } }));
    fs.writeFileSync(path.join(dir, "test", "redteam.test.ts"), 'it("rejects malformed input", () => { expect(() => JSON.parse("{")).toThrow(); });\n');
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(dir, "scripts", "benchmark.mjs"), "console.log('10 ms, 0 crashes');\n");
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(dir, "docs", "BENCHMARK.md"), "# Benchmark\n\n| Scenario | ms |\n| --- | --- |\n| Synthetic | 12.4 ms (0 crashes) |\n");

    for (let i = 0; i < fileCount; i += 1) {
      const sub = path.join(dir, "src", `pkg-${String(i % 25)}`);
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, `mod-${String(i)}.ts`), `export const n = ${String(i)};\n`);
    }
    return dir;
  }

  async function timeBigRepoAudit(fileCount: number): Promise<{ elapsed: number; failing: string[] }> {
    const dir = makeBigRepo(fileCount);
    const t0 = performance.now();
    const report = await auditRepo(dir, { maxScanFiles: 2500, design: { maxMicroFiles: { warn: 2000, fail: 2000 } } });
    const elapsed = performance.now() - t0;
    return { elapsed, failing: report.checks.filter((c) => c.status === "fail").map((c) => c.id) };
  }

  it("audits a 1,200-file repository without quadratic slowdown", async () => {
    // Paired comparison: 4x the files may take at most 8x as long (linear is 4x, quadratic 16x),
    // plus a fixed allowance for runner noise. Unlike a wall-clock ceiling, this holds on slow CI runners.
    const small = await timeBigRepoAudit(300);
    const large = await timeBigRepoAudit(1200);

    // The orphan modules are unused exports, which the composed guardrails.dead-exports check fails.
    expect(large.failing).toEqual(["guardrails.dead-exports"]);
    expect(large.elapsed).toBeLessThan(small.elapsed * 8 + 1000);
  }, 120_000);

  it("handles a 5 MiB malformed package.json safely via bounded reads without OOM", async () => {
    const dir = makeTmpDir();
    const hugeMalformed = "{\"name\": \"" + "x".repeat(5 * 1024 * 1024);
    fs.writeFileSync(path.join(dir, "package.json"), hugeMalformed);

    const t0 = performance.now();
    const report = await auditRepo(dir, { maxFileBytes: 128 * 1024 });
    const elapsed = performance.now() - t0;

    const pkgCheck = report.checks.find((c) => c.id === "package.valid-json");
    expect(pkgCheck?.status).toBe("fail");
    expect(elapsed).toBeLessThan(500);
  });

  it("runs 16 concurrent audits deterministically with identical JSON outputs", async () => {
    // A fixed 300-file fixture in its own git work tree, audited offline. Auditing this
    // repository itself ran `npm audit` (a synchronous network subprocess) 16 times and
    // re-scanned ~14k lines of source per audit; under v8 coverage that took 30-56 s on
    // CI runners and timed out at 60 s on Windows / Node 22. The fixture keeps the
    // concurrency and determinism checks (git listing, scans, guardrails) well clear of
    // the timeout. The 120 s budget matches the 1,200-file stress test so a slow
    // Windows coverage run that finishes a few seconds past 60 s still passes.
    const fixture = makeBigRepo(300);
    execFileSync("git", ["init", "-q"], { cwd: fixture, stdio: "ignore" });
    const reports = await Promise.all(Array.from({ length: 16 }, () => auditRepo(fixture, { offline: true })));
    expect(reports[0]?.checks.length ?? 0).toBeGreaterThan(0);
    const baseline = JSON.stringify(reports[0]);
    for (const r of reports) {
      expect(JSON.stringify(r)).toBe(baseline);
    }
  }, 120_000);
});
