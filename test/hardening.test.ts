import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, loadStandardConfig } from "../src/config.js";
import { listRepoFilesSafe, readRepoFileBounded } from "../src/fsSafe.js";
import { evaluateRatchet, writeRatchetBaseline } from "../src/ratchet.js";
import type { ArchitectureSummary } from "../src/types.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "std-hardening-"));
}

function sampleSummary(): ArchitectureSummary {
  return {
    filesAnalyzed: 1,
    functionsAnalyzed: 1,
    maxFileLoc: 20,
    maxFunctionLoc: 10,
    maxParams: 2,
    maxNestingDepth: 1,
    maxCyclomatic: 2,
    maxCognitive: 2,
    maxFileCognitive: 4,
    totalCognitive: 4,
    maxFanOut: 1,
    circularImports: [],
    swallowedCatches: 0,
    explicitAny: 0,
    minFileCoveragePct: 95,
    hotspots: [],
    fileHotspots: [],
  };
}

describe("failure-mode hardening regressions", () => {
  it("fails closed on NaN, negative, zero, and infinite maxBytes in readRepoFileBounded (FM-029)", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "a.txt"), "hello world\n");
    for (const bad of [Number.NaN, 0, -10, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = readRepoFileBounded(dir, "a.txt", bad);
      expect(res.content).toBeNull();
      expect(res.error).toMatch(/finite positive/);
    }
  });

  it("guards NaN and negative maxFiles/maxDepth in listRepoFilesSafe (FM-029)", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "a.ts"), "export const x = 1;\n");
    const res = listRepoFilesSafe(dir, ".", { maxFiles: Number.NaN, maxDepth: -1 });
    expect(res.files).toContain("a.ts");
  });

  it("ignores NaN and negative inline threshold overrides in loadStandardConfig (FM-029)", () => {
    const dir = makeTempDir();
    const cfg = loadStandardConfig(dir, 65536, {
      thresholds: { cyclomatic: { warn: Number.NaN, fail: Number.POSITIVE_INFINITY } },
      security: { promptInjectionThreshold: Number.NaN, maxEntropyBlobChars: -5 },
    });
    expect(cfg.thresholds.cyclomatic).toEqual(DEFAULT_THRESHOLDS.cyclomatic);
    expect(cfg.security.promptInjectionThreshold).toBe(4);
    expect(cfg.security.maxEntropyBlobChars).toBe(160);
  });

  it("writes ratchet baseline atomically and rejects negative or out-of-range coverage baselines (FM-006 / FM-029)", () => {
    const dir = makeTempDir();
    const summary = sampleSummary();
    const written = writeRatchetBaseline(dir, summary, { force: true });
    expect(written.action).toBe("created");
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);

    const tampered = { ...written.baseline, maxCyclomatic: -1 };
    fs.writeFileSync(path.join(dir, ".sovereign-ratchet.json"), JSON.stringify(tampered));
    expect(evaluateRatchet(dir, 65536, summary).check.status).toBe("fail");

    const badCov = { ...written.baseline, minFileCoveragePct: 150 };
    fs.writeFileSync(path.join(dir, ".sovereign-ratchet.json"), JSON.stringify(badCov));
    expect(evaluateRatchet(dir, 65536, summary).check.status).toBe("fail");
  });

  it("documents FM-026 through FM-031 in docs/FAILURE_MODES.md", () => {
    const doc = fs.readFileSync(path.resolve("docs/FAILURE_MODES.md"), "utf8");
    for (const id of ["FM-026", "FM-027", "FM-028", "FM-029", "FM-030", "FM-031"]) {
      expect(doc).toContain(`## ${id}:`);
    }
  });
});
