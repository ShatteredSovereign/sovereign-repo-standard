import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/cli.js";
import {
  auditRepo,
  collectPerFileRegressions,
  measureTsErrors,
  normalizeTsErrorsByFile,
  RATCHET_FILE_NAME,
  toPosixRelPath,
  writeRatchetBaseline,
} from "../src/index.js";

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-pftb-"));
  tmpDirs.push(dir);
  return dir;
}

function makeIo(): { io: CliIo; out: () => string; err: () => string } {
  let stdout = "";
  let stderr = "";
  return {
    io: {
      stdout: (chunk) => {
        stdout += chunk;
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
      isInteractive: false,
      isCi: true,
      version: "0.7.0",
    },
    out: () => stdout,
    err: () => stderr,
  };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function writeTsRepo(dir: string, files: Record<string, string>): void {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext" },
      include: ["src"],
    }),
  );
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "fixture", version: "1.0.0", type: "module" }),
  );
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

const CLEAN = "export const value: number = 1;\n";
const TYPE_ERROR = 'export const value: number = "bad";\n';

describe("optional per-file TypeScript error baseline (zero-hide ratchet)", () => {
  it("normalizes Windows and POSIX baseline paths to the same keys", () => {
    expect(toPosixRelPath("src\\nested\\file.ts")).toBe("src/nested/file.ts");
    const normalized = normalizeTsErrorsByFile({ "src\\a.ts": 1, "src/b.ts": 0 });
    expect(normalized).toEqual({ "src/a.ts": 1, "src/b.ts": 0 });
  });

  it("fails the equal-total swap in per-file mode and names File B, while aggregate mode stays compatible", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, {
      "src/a.ts": TYPE_ERROR,
      "src/b.ts": CLEAN,
    });

    const before = measureTsErrors(dir, {
      files: ["src/a.ts", "src/b.ts"],
      sourceRoots: ["src"],
      tsconfigs: ["tsconfig.json"],
    });
    expect(before.available).toBe(true);
    expect(before.total).toBe(1);
    expect(before.byFile["src/a.ts"]).toBe(1);
    expect(before.byFile["src/b.ts"] ?? 0).toBe(0);

    const metrics = {
      filesAnalyzed: 2,
      functionsAnalyzed: 0,
      maxFileLoc: 1,
      maxFunctionLoc: 0,
      maxParams: 0,
      maxNestingDepth: 0,
      maxCyclomatic: 0,
      maxCognitive: 0,
      maxFileCognitive: 0,
      totalCognitive: 0,
      maxFanOut: 0,
      circularImports: [],
      swallowedCatches: 0,
      explicitAny: 0,
      minFileCoveragePct: null,
      hotspots: [],
      fileHotspots: [],
    };

    writeRatchetBaseline(dir, metrics, {
      force: true,
      tsErrors: before,
      tsErrorMode: "aggregate",
    });
    const aggregateBaseline = JSON.parse(fs.readFileSync(path.join(dir, RATCHET_FILE_NAME), "utf8")) as {
      tsErrorCount: number;
      tsErrorMode: string;
      tsErrorsByFile?: Record<string, number>;
    };
    expect(aggregateBaseline.tsErrorCount).toBe(1);
    expect(aggregateBaseline.tsErrorMode).toBe("aggregate");
    expect(aggregateBaseline.tsErrorsByFile).toBeUndefined();

    writeTsRepo(dir, {
      "src/a.ts": CLEAN,
      "src/b.ts": TYPE_ERROR,
    });

    const after = measureTsErrors(dir, {
      files: ["src/a.ts", "src/b.ts"],
      sourceRoots: ["src"],
      tsconfigs: ["tsconfig.json"],
    });
    expect(after.total).toBe(1);
    expect(after.byFile["src/a.ts"] ?? 0).toBe(0);
    expect(after.byFile["src/b.ts"]).toBe(1);

    const aggregateReport = await auditRepo(dir, { offline: true });
    const aggregateCheck = aggregateReport.checks.find((c) => c.id === "ratchet.ts-errors");
    expect(aggregateCheck?.status).toBe("pass");
    expect(aggregateCheck?.message).toContain("Aggregate TypeScript error count held or improved");

    writeRatchetBaseline(dir, metrics, {
      force: true,
      tsErrors: before,
      tsErrorMode: "per-file",
    });
    const perFileReport = await auditRepo(dir, { offline: true });
    const perFileCheck = perFileReport.checks.find((c) => c.id === "ratchet.ts-errors");
    expect(perFileCheck?.status).toBe("fail");
    expect(perFileCheck?.message).toContain("src/b.ts");
    expect(perFileCheck?.message).toContain("baseline 0");
    expect(perFileCheck?.message).toContain("current 1");
    expect(perFileReport.passed).toBe(false);
  });

  it("treats a new file missing from the per-file baseline as starting at 0", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, { "src/a.ts": CLEAN });
    const before = measureTsErrors(dir, {
      files: ["src/a.ts"],
      sourceRoots: ["src"],
      tsconfigs: ["tsconfig.json"],
    });
    const audit = await auditRepo(dir, { offline: true });
    expect(audit.metrics).toBeDefined();
    if (audit.metrics === undefined) return;
    writeRatchetBaseline(dir, audit.metrics, { force: true, tsErrors: before, tsErrorMode: "per-file" });

    fs.writeFileSync(path.join(dir, "src", "c.ts"), TYPE_ERROR);
    const report = await auditRepo(dir, { offline: true });
    const check = report.checks.find((c) => c.id === "ratchet.ts-errors");
    expect(check?.status).toBe("fail");
    expect(check?.message).toContain("src/c.ts");
    expect(check?.message).toContain("baseline 0");
  });

  it("tightens a per-file baseline downward when ratchet init --force --per-file is re-run", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, { "src/a.ts": TYPE_ERROR, "src/b.ts": CLEAN });
    const initIo = makeIo();
    expect(await runCli(["ratchet", "init", dir, "--per-file", "--json"], initIo.io)).toBe(0);
    const created = JSON.parse(fs.readFileSync(path.join(dir, RATCHET_FILE_NAME), "utf8")) as {
      tsErrorMode: string;
      tsErrorsByFile: Record<string, number>;
    };
    expect(created.tsErrorMode).toBe("per-file");
    expect(created.tsErrorsByFile["src/a.ts"]).toBe(1);

    fs.writeFileSync(path.join(dir, "src", "a.ts"), CLEAN);
    const tightenIo = makeIo();
    expect(await runCli(["ratchet", "init", dir, "--per-file", "--force"], tightenIo.io)).toBe(0);
    const tightened = JSON.parse(fs.readFileSync(path.join(dir, RATCHET_FILE_NAME), "utf8")) as {
      tsErrorsByFile: Record<string, number>;
      tsErrorCount: number;
    };
    expect(tightened.tsErrorCount).toBe(0);
    expect(tightened.tsErrorsByFile["src/a.ts"] ?? 0).toBe(0);
  });

  it("skips TypeScript error measurement until a TS error baseline is recorded", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, { "src/a.ts": TYPE_ERROR });
    const skipped = await auditRepo(dir, { offline: true });
    expect(skipped.tsErrors?.total).toBe(0);
    expect(skipped.checks.find((c) => c.id === "ratchet.ts-errors")?.status).toBe("skip");

    const measured = await auditRepo(dir, { offline: true, measureTsErrors: true });
    expect(measured.tsErrors?.total).toBe(1);
    expect(measured.tsErrors?.byFile["src/a.ts"]).toBe(1);
  });

  it("collects per-file regressions without letting a fix hide a new error", () => {
    const regressions = collectPerFileRegressions(
      { "src/a.ts": 1, "src/b.ts": 0 },
      { "src/a.ts": 0, "src/b.ts": 1 },
    );
    expect(regressions).toEqual([{ file: "src/b.ts", baseline: 0, current: 1 }]);
  });
});

describe("explicit source and extension roots", () => {
  it("keeps default single-root scanning limited to src/ when no roots are configured", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, {
      "src/ok.ts": "export function ok(): number { return 1; }\n",
      "extensions/demo/src/hot.ts": hotFunctionSource(),
    });
    const report = await auditRepo(dir, { offline: true });
    expect(report.metrics?.filesAnalyzed).toBe(1);
    expect(report.checks.find((c) => c.id === "verification.configured-inputs")?.status).toBe("skip");
  });

  it("scans configured extension roots for complexity and TypeScript files", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, {
      "src/ok.ts": "export function ok(): number { return 1; }\n",
      "extensions/demo/src/hot.ts": hotFunctionSource(),
    });
    fs.writeFileSync(
      path.join(dir, "sovereign-standard.json"),
      JSON.stringify({ extensionRoots: ["extensions/demo/src"] }),
    );
    const report = await auditRepo(dir, { offline: true });
    expect(report.metrics?.filesAnalyzed).toBe(2);
    expect(report.checks.find((c) => c.id === "verification.configured-inputs")?.status).toBe("pass");
    const cognitive = report.checks.find((c) => c.id === "architecture.cognitive-complexity");
    expect(cognitive?.status === "fail" || cognitive?.status === "warn").toBe(true);
    expect(cognitive?.message).toContain("extensions/demo/src/hot.ts");
  });

  it("accepts --roots and --extension-roots CLI flags on audit", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, {
      "src/ok.ts": "export function ok(): number { return 1; }\n",
      "packages/ext/src/lib.ts": "export function lib(): number { return 2; }\n",
    });
    const io = makeIo();
    const code = await runCli(
      ["audit", dir, "--offline", "--json", "--roots", "src", "--extension-roots", "packages/ext/src"],
      io.io,
    );
    expect(code).toBe(1);
    const parsed = JSON.parse(io.out()) as { metrics?: { filesAnalyzed: number } };
    expect(parsed.metrics?.filesAnalyzed).toBe(2);
  });
});

describe("coverage errors for missing or empty configured inputs", () => {
  it("fails closed when a configured root path does not exist", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, { "src/ok.ts": CLEAN });
    fs.writeFileSync(
      path.join(dir, "sovereign-standard.json"),
      JSON.stringify({ roots: ["src", "extensions/missing"] }),
    );
    const report = await auditRepo(dir, { offline: true });
    const check = report.checks.find((c) => c.id === "verification.configured-inputs");
    expect(check?.status).toBe("fail");
    expect(check?.message).toContain("configured root does not exist: extensions/missing");
    expect(report.passed).toBe(false);
  });

  it("fails closed when a configured root exists but matches zero source files", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, { "src/ok.ts": CLEAN });
    fs.mkdirSync(path.join(dir, "extensions", "empty"), { recursive: true });
    fs.writeFileSync(path.join(dir, "extensions", "empty", "README.md"), "no sources\n");
    const report = await auditRepo(dir, {
      offline: true,
      roots: ["src"],
      extensionRoots: ["extensions/empty"],
    });
    const check = report.checks.find((c) => c.id === "verification.configured-inputs");
    expect(check?.status).toBe("fail");
    expect(check?.message).toContain("configured root matches zero source files: extensions/empty");
  });

  it("fails closed when an explicitly configured tsconfig or input path is missing", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, { "src/ok.ts": CLEAN });
    const report = await auditRepo(dir, {
      offline: true,
      tsconfig: "tsconfig.missing.json",
      inputs: ["docs/required.md"],
    });
    const check = report.checks.find((c) => c.id === "verification.configured-inputs");
    expect(check?.status).toBe("fail");
    expect(check?.message).toContain("configured tsconfig does not exist: tsconfig.missing.json");
    expect(check?.message).toContain("configured input does not exist: docs/required.md");
  });

  it("fails closed when roots are explicitly configured as an empty list", async () => {
    const dir = makeTmpDir();
    writeTsRepo(dir, { "src/ok.ts": CLEAN });
    fs.writeFileSync(path.join(dir, "sovereign-standard.json"), JSON.stringify({ roots: [] }));
    const report = await auditRepo(dir, { offline: true });
    const check = report.checks.find((c) => c.id === "verification.configured-inputs");
    expect(check?.status).toBe("fail");
    expect(check?.message).toMatch(/empty|zero source files|does not exist/);
  });
});

function hotFunctionSource(): string {
  return `export function hot(a: boolean, b: boolean, c: boolean, d: boolean): number {
  if (a) {
    if (b) {
      if (c) {
        if (d) return 1;
      }
    }
  }
  return 0;
}
`;
}
