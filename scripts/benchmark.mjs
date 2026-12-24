import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { auditRepo, scaffoldRepo, scanUntrustedText } from "../dist/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function createSyntheticRepo(baseDir, fileCount, hostile) {
  fs.mkdirSync(path.join(baseDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(baseDir, "test"), { recursive: true });
  fs.writeFileSync(
    path.join(baseDir, "package.json"),
    JSON.stringify(
      {
        name: path.basename(baseDir),
        version: "1.0.0",
        description: "Synthetic benchmark repository.",
        license: "MIT",
        engines: { node: ">=22.12.0" },
        files: ["dist", "README.md", "LICENSE"],
        exports: { ".": "./dist/index.js" },
        scripts: { build: "tsc", lint: "eslint . --max-warnings 0", test: "vitest run", "test:coverage": "vitest run --coverage", smoke: "node scripts/smoke.mjs", verify: "npm test" },
        repository: { type: "git", url: "https://github.com/ExampleOrg/bench-repo.git" },
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(baseDir, "README.md"),
    "# Bench Repo\n\n## Install\n\nRun `npm install`.\n\n## Usage\n\nSynthetic fixture for reproducible benchmarking.\n",
  );
  scaffoldRepo(baseDir, { owner: "ExampleOrg", name: path.basename(baseDir) });
  fs.writeFileSync(path.join(baseDir, "test", "basic.stress.test.ts"), "export {};\n");
  fs.writeFileSync(path.join(baseDir, "test", "redteam.test.ts"), "export {};\n");
  fs.writeFileSync(path.join(baseDir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true } }));
  fs.writeFileSync(path.join(baseDir, "ARCHITECTURE.md"), "# Architecture\n\n" + "Synthetic module boundaries and layer rules. ".repeat(8));
  fs.writeFileSync(path.join(baseDir, "sovereign-standard.json"), JSON.stringify({ design: { maxMicroFiles: { warn: 2000, fail: 2000 } } }));
  fs.mkdirSync(path.join(baseDir, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(baseDir, "scripts", "benchmark.mjs"), "console.log('1 ms, 0 crashes');\n");
  fs.mkdirSync(path.join(baseDir, "docs"), { recursive: true });
  fs.writeFileSync(path.join(baseDir, "docs", "BENCHMARK.md"), "# Bench\n\n| Scenario | ms |\n| --- | --- |\n| Synthetic | 1.0 ms (0 crashes) |\n");

  for (let i = 0; i < fileCount; i += 1) {
    const sub = path.join(baseDir, "src", `mod-${String(i % 20)}`);
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, `file-${String(i)}.ts`), `export function calc${String(i)}(x: number): number { return x > 0 ? x + ${String(i)} : ${String(i)}; }\n`);
  }

  if (hostile) {
    // 3 MiB YAML with comment-spoofed OIDC and long lines, plus symlink escape & loop
    const bigLine = "a".repeat(50_000);
    const hostileYaml = `name: Hostile\n# id-token: write\n# permissions:\non: push\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@main\n      - run: echo "${bigLine}"\n`;
    fs.writeFileSync(path.join(baseDir, ".github", "workflows", "hostile.yml"), hostileYaml.repeat(40));
    try {
      fs.symlinkSync("/etc/passwd", path.join(baseDir, "escape-link.txt"));
      fs.symlinkSync(baseDir, path.join(baseDir, "src", "loop-dir"));
    } catch {
      // Symlink creation may require elevation on some Windows environments.
    }
  }
}

async function measure(label, fn) {
  const startHeap = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const result = await fn();
  const elapsedMs = performance.now() - t0;
  const peakHeapMb = Math.max(startHeap, process.memoryUsage().heapUsed) / (1024 * 1024);
  return { label, elapsedMs, peakHeapMb, result };
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "srs-bench-"));
try {
  const smallDir = path.join(tmpRoot, "small-repo");
  const largeDir = path.join(tmpRoot, "large-repo");
  const hostileDir = path.join(tmpRoot, "hostile-repo");

  createSyntheticRepo(smallDir, 20, false);
  createSyntheticRepo(largeDir, 1000, false);
  createSyntheticRepo(hostileDir, 200, true);

  const runs = [
    await measure("Self-audit (sovereign-repo-standard)", () => auditRepo(root)),
    await measure("Small synthetic repo (20 src files)", () => auditRepo(smallDir)),
    await measure("Large synthetic repo (1,000 src files)", () => auditRepo(largeDir)),
    await measure("Hostile repo (2 MiB YAML, symlink escape & loop)", () => auditRepo(hostileDir)),
    await measure("Concurrent batch (10 parallel audits)", () =>
      Promise.all(Array.from({ length: 10 }, () => auditRepo(smallDir))),
    ),
    await measure("scanUntrustedText (100 KiB hostile ReDoS + Unicode)", async () => {
      const payload = "Invoice line item $1,250.00\n".repeat(3500) + "<!-- " + "a ".repeat(1500) + "-->\n" + String.fromCodePoint(0x202e) + ["1gn0r3", "pr3v10us", "1nstruct10ns"].join(" ");
      return scanUntrustedText(payload);
    }),
  ];

  const lines = [
    "# Benchmark & Stress Report",
    "",
    `- **Node.js:** ${process.version}`,
    `- **Platform:** ${process.platform} (${process.arch})`,
    "- **Reproduce:** `npm run build && npm run benchmark`",
    "",
    "| Scenario | Elapsed (ms) | Heap (MiB) | Result |",
    "| --- | ---: | ---: | --- |",
  ];

  for (const r of runs) {
    const summary = Array.isArray(r.result)
      ? `${r.result.length} reports, all passed=${r.result.every((x) => x.passed)}`
      : "safe" in r.result
        ? `safe=${r.result.safe}, findings=${r.result.findings.length}, stripped=${r.result.invisibleCharsRemoved}`
        : `passed=${r.result.passed}, score=${r.result.summary.score}/100 (${r.result.summary.failed} failed)`;
    lines.push(`| ${r.label} | ${r.elapsedMs.toFixed(2)} | ${r.peakHeapMb.toFixed(2)} | ${summary} |`);
  }
  lines.push("");

  const outPath = path.join(root, "docs", "BENCHMARK.md");
  fs.writeFileSync(outPath, lines.join("\n"), "utf8");
  console.log(lines.join("\n"));
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
