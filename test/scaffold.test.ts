import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditRepo, scaffoldRepo } from "../src/index.js";

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "srs-scaffold-"));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("scaffoldRepo", () => {
  it("supports dry-run without writing files", () => {
    const dir = makeTmpDir();
    const res = scaffoldRepo(dir, { owner: "Acme", name: "acme-tool", dryRun: true });
    expect(res.dryRun).toBe(true);
    expect(res.actions.length).toBeGreaterThanOrEqual(10);
    expect(res.actions.every((a) => a.action === "created")).toBe(true);
    expect(fs.existsSync(path.join(dir, "SECURITY.md"))).toBe(false);
  });

  it("creates missing files, skips existing by default, and overwrites with --force", () => {
    const dir = makeTmpDir();
    fs.writeFileSync(path.join(dir, "SECURITY.md"), "CUSTOM SECURITY\n");

    const first = scaffoldRepo(dir, { owner: "Acme", name: "acme-tool" });
    const secFirst = first.actions.find((a) => a.path === "SECURITY.md");
    expect(secFirst?.action).toBe("skipped");
    expect(fs.readFileSync(path.join(dir, "SECURITY.md"), "utf8")).toBe("CUSTOM SECURITY\n");

    const forced = scaffoldRepo(dir, { owner: "Acme", name: "acme-tool", force: true });
    const secForced = forced.actions.find((a) => a.path === "SECURITY.md");
    expect(secForced?.action).toBe("overwritten");
    expect(fs.readFileSync(path.join(dir, "SECURITY.md"), "utf8")).toContain("Acme/acme-tool/security/advisories/new");
  });

  it("scaffolds a repo that passes strict auditRepo when paired with README, package.json, and tests", async () => {
    const dir = makeTmpDir();
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "clean-lib",
        version: "0.1.0",
        description: "Clean library",
        license: "MIT",
        engines: { node: ">=22.12.0" },
        files: ["dist", "README.md", "LICENSE"],
        exports: { ".": "./dist/index.js" },
        scripts: { build: "tsc", lint: "eslint . --max-warnings 0", test: "vitest run", "test:coverage": "vitest run --coverage", smoke: "node scripts/smoke.mjs", verify: "npm test" },
        repository: { type: "git", url: "https://github.com/Acme/clean-lib.git" },
      }),
    );
    fs.writeFileSync(
      path.join(dir, "README.md"),
      "# clean-lib\n\n## Install\n\n`npm install clean-lib`\n\n## Usage\n\nClean dependency-free library with clear documented boundaries.\n",
    );
    fs.mkdirSync(path.join(dir, "test"), { recursive: true });
    fs.writeFileSync(path.join(dir, "test", "basic.stress.test.ts"), "export {};\n");
    fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true } }));
    fs.writeFileSync(path.join(dir, "test", "redteam.test.ts"), 'it("rejects malformed input", () => { expect(() => JSON.parse("{")).toThrow(); });\n');
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(dir, "scripts", "benchmark.mjs"), "console.log('10 ms, 0 crashes');\n");
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(dir, "docs", "BENCHMARK.md"), "# Benchmark\n\n| Scenario | ms |\n| --- | --- |\n| Synthetic | 12.4 ms (0 crashes) |\n");

    scaffoldRepo(dir);
    const report = await auditRepo(dir, { strict: true });
    expect(report.passed).toBe(true);
    expect(report.summary.score).toBe(100);
  });
});
