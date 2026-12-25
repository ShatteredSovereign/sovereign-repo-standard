import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditRepo,
  loadTsconfigPaths,
  resolveTsconfigAlias,
  runPackageExportsCheck,
  runTsTypeAwareChecks,
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Optional TypeScript compiler API checks (types.floating-promises)", () => {
  it("skips gracefully when optional typescript peer is absent", () => {
    const dir = makeTempDir("srs-no-ts-");
    const checks = runTsTypeAwareChecks({
      rootDir: dir,
      files: ["src/index.ts"],
      tsModule: null,
    });
    expect(checks).toHaveLength(1);
    expect(checks[0]?.id).toBe("types.floating-promises");
    expect(checks[0]?.status).toBe("skip");
    expect(checks[0]?.message).toContain("Optional peer dependency 'typescript' is not installed");
  });

  it("detects true floating promises and ignores properly handled ones", () => {
    const dir = makeTempDir("srs-fp-");
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "src/cases.ts"),
      [
        "async function work(): Promise<number> { return 42; }",
        "function maybeWork(flag: boolean): Promise<void> | undefined { return flag ? Promise.resolve() : undefined; }",
        "function syncWork(): number { return 1; }",
        "",
        "export async function goodCases(): Promise<number> {",
        "  await work();",
        "  void work();",
        "  const p = work();",
        "  work().catch(() => 0);",
        "  work().then(() => 1, () => 0);",
        "  syncWork();",
        "  // floating-promise-ok: intentional fire-and-forget in test",
        "  work();",
        "  return p;",
        "}",
        "",
        "export function badCases(): void {",
        "  work();",
        "  Promise.resolve(1).then(() => {});",
        "  maybeWork(true);",
        "}",
      ].join("\n"),
    );

    const checks = runTsTypeAwareChecks({
      rootDir: dir,
      files: ["src/cases.ts"],
    });
    expect(checks).toHaveLength(1);
    expect(checks[0]?.status).toBe("fail");
    expect(checks[0]?.message).toContain("3 unhandled floating promise(s)");
    expect(checks[0]?.message).toContain("src/cases.ts:18");
    expect(checks[0]?.message).toContain("src/cases.ts:19");
    expect(checks[0]?.message).toContain("src/cases.ts:20");
  });
});

describe("tsconfig.json paths alias resolution in import graph", () => {
  it("parses JSONC tsconfig paths and detects aliased circular imports and layer violations", async () => {
    const dir = makeTempDir("srs-alias-");
    fs.mkdirSync(path.join(dir, "src/utils"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "tsconfig.json"),
      [
        "{",
        "  // JSONC comment",
        '  "compilerOptions": {',
        '    "baseUrl": ".",',
        '    "paths": {',
        '      "@/*": ["src/*"],',
        "    },",
        "  },",
        "}",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(dir, "src/utils/a.ts"), 'import { b } from "@/utils/b";\nexport const a = () => b();\n');
    fs.writeFileSync(path.join(dir, "src/utils/b.ts"), 'import { a } from "@/utils/a";\nexport const b = () => a();\n');
    fs.writeFileSync(path.join(dir, "src/cli.ts"), "export function run(): void {}\n");
    fs.writeFileSync(path.join(dir, "src/lib.ts"), 'import { run } from "@/cli";\nexport const callCli = () => run();\n');

    const cfg = loadTsconfigPaths(dir, 1024 * 1024);
    expect(cfg).not.toBeNull();
    const known = new Set(["src/utils/a.ts", "src/utils/b.ts", "src/cli.ts", "src/lib.ts"]);
    expect(cfg !== null ? resolveTsconfigAlias("@/utils/b", cfg, known) : null).toBe("src/utils/b.ts");

    const report = await auditRepo(dir, { offline: true, guardrails: { disabled: true } });
    const cycleCheck = report.checks.find((c) => c.id === "architecture.circular-imports");
    expect(cycleCheck?.status).toBe("fail");
    const layerCheck = report.checks.find((c) => c.id === "architecture.layer-boundaries");
    expect(layerCheck?.status).toBe("fail");
  });
});

describe("Packed-tarball & package exports verification (package.exports-targets)", () => {
  it("passes when built exports, types, bin, and files are valid", () => {
    const dir = makeTempDir("srs-pkg-ok-");
    fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
    fs.writeFileSync(path.join(dir, "dist/index.js"), "export const x = 1;\n");
    fs.writeFileSync(path.join(dir, "dist/index.d.ts"), "export declare const x: number;\n");
    fs.writeFileSync(path.join(dir, "dist/bin.js"), "#!/usr/bin/env node\n");

    const res = runPackageExportsCheck(dir, {
      type: "module",
      main: "./dist/index.js",
      types: "./dist/index.d.ts",
      bin: { demo: "./dist/bin.js" },
      exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } },
      files: ["dist", "README.md"],
    });
    expect(res.status).toBe("pass");
  });

  it("catches missing built targets, missing .d.ts, and files omissions", () => {
    const dir = makeTempDir("srs-pkg-bad-");
    fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
    fs.writeFileSync(path.join(dir, "dist/index.js"), "export const x = 1;\n");

    const res = runPackageExportsCheck(dir, {
      type: "module",
      types: "./dist/missing.d.ts",
      exports: { ".": { types: "./dist/missing.d.ts", import: "./dist/index.js" } },
      files: ["dist", "!dist/missing.d.ts"],
    });
    expect(res.status).toBe("fail");
    expect(res.message).toContain('is not included by package.json "files"');
    expect(res.message).toContain("target file is missing");
  });

  it("catches types condition order and ESM/CJS mismatches", () => {
    const dir = makeTempDir("srs-pkg-esm-");
    const res = runPackageExportsCheck(dir, {
      type: "module",
      exports: {
        ".": {
          import: "./dist/index.cjs",
          types: "./dist/index.d.ts",
          require: "./dist/index.js",
        },
      },
    });
    expect(res.status).toBe("fail");
    expect(res.message).toContain('"types" condition must appear before');
    expect(res.message).toContain("points to CommonJS .cjs");
    expect(res.message).toContain("points to .js instead of .cjs");
  });

  it("catches CJS package ESM mismatches, non-dts types, and traversal targets", () => {
    const dir = makeTempDir("srs-pkg-cjs-");
    fs.writeFileSync(path.join(dir, "index.js"), "module.exports = {};\n");
    fs.writeFileSync(path.join(dir, "index.mjs"), "export {};\n");
    const res = runPackageExportsCheck(dir, {
      exports: {
        ".": {
          types: "./index.js",
          import: "./index.js",
          require: "./index.mjs",
        },
        "./escape": "../outside.js",
      },
    });
    expect(res.status).toBe("fail");
    expect(res.message).toContain('"import" in CJS package');
    expect(res.message).toContain('"require" points to ESM .mjs');
    expect(res.message).toContain("does not point to a .d.ts/.d.mts/.d.cts");
    expect(res.message).toContain("points outside package root");
  });

  it("catches symlink escape in dist export target (FM-008)", () => {
    const dir = makeTempDir("srs-pkg-sym-");
    const outside = makeTempDir("srs-pkg-out-");
    const secretFile = path.join(outside, "outside.js");
    fs.writeFileSync(secretFile, "export const secret = 1;\n");
    fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
    fs.symlinkSync(secretFile, path.join(dir, "dist/index.js"));

    const res = runPackageExportsCheck(dir, {
      type: "module",
      exports: { ".": { import: "./dist/index.js" } },
      files: ["dist"],
    });
    expect(res.status).toBe("fail");
    expect(res.message).toContain("symlink escapes package root");
  });
});
