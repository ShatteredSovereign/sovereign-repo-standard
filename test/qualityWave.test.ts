/**
 * v0.4.0 quality-wave tests: purity, type honesty, dead code, clones,
 * dependency direction, bounded resources, test honesty, supply chain,
 * and comment/JSDoc hygiene, including adversarial evasion fixtures.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditRepo } from "../src/index.js";
import type { CheckResult } from "../src/index.js";

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const HEADER = "/**\n * Fixture module.\n *\n * @packageDocumentation\n */\n";

interface RepoSpec {
  readonly files: Readonly<Record<string, string>>;
  readonly pkg?: Record<string, unknown>;
  readonly config?: Record<string, unknown>;
}

function writeRepo(spec: RepoSpec): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-quality-"));
  tmpDirs.push(dir);
  const pkg = {
    name: "fixture",
    version: "1.0.0",
    main: "./dist/index.js",
    bin: { fixture: "./dist/bin.js" },
    ...(spec.pkg ?? {}),
  };
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg, null, 2));
  if (spec.config !== undefined) {
    fs.writeFileSync(path.join(dir, "sovereign-standard.json"), JSON.stringify(spec.config));
  }
  for (const [rel, content] of Object.entries(spec.files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const needsHeader = rel.startsWith("src/") && rel !== "src/noheader.ts" && !content.startsWith("/**") && !content.startsWith("#!");
    fs.writeFileSync(full, needsHeader ? HEADER + content : content);
  }
  return dir;
}

async function check(spec: RepoSpec, id: string): Promise<CheckResult> {
  const report = await auditRepo(writeRepo(spec));
  const found = report.checks.find((c) => c.id === id);
  if (found === undefined) throw new Error("missing check " + id);
  return found;
}

const ONE = "/** Return the constant one. */\nexport function one(): number {\n  return 1;\n}\n";

describe("purity checks", () => {
  it("flags library side effects but exempts bin and configured CLI files", async () => {
    const bad = await check(
      { files: { "src/index.ts": "/** Run with side effects. */\nexport function run(): void {\n  console.log(process.env.HOME);\n  process.exit(1);\n}\n" } },
      "purity.library-side-effects",
    );
    expect(bad.status).toBe("warn");
    expect(bad.message).toContain("console.log");
    const ok = await check(
      {
        files: {
          "src/index.ts": ONE,
          "src/bin.ts": "console.error(process.env.X);\nprocess.exit(0);\n",
          "src/runner.ts": "/** Configured CLI runner. */\nexport function go(): void {\n  console.log('cli');\n}\n",
        },
        config: { quality: { cliFiles: ["src/runner.ts"] } },
      },
      "purity.library-side-effects",
    );
    expect(ok.status).toBe("pass");
  });

  it("flags floating .then chains and accepts awaited, returned, assigned, and caught chains", async () => {
    const bad = await check(
      { files: { "src/index.ts": "declare function load(): Promise<number>;\n/** Fire and forget. */\nexport function run(): void {\n  load().then((v) => v);\n}\n" } },
      "purity.floating-promises",
    );
    expect(bad.status).toBe("warn");
    const ok = await check(
      {
        files: {
          "src/index.ts": [
            "declare function load(): Promise<number>;",
            "/** Await the chain. */",
            "export async function a(): Promise<void> {",
            "  await load().then((v) => v);",
            "}",
            "/** Return the chain to the caller. */",
            "export function b(): Promise<number> {",
            "  return load().then((v) => v);",
            "}",
            "/** Assign and catch chains explicitly. */",
            "export function c(): void {",
            "  const p = load().then((v) => v);",
            "  void p;",
            "  load().then((v) => v).catch(() => undefined);",
            "  load().then((v) => v).then((v) => v).catch(() => undefined);",
            "}",
            "",
          ].join("\n"),
        },
      },
      "purity.floating-promises",
    );
    expect(ok.status).toBe("pass");
  });

  it("flags core modules that import I/O built-ins, inferred or configured", async () => {
    const inferred = await check(
      { files: { "src/index.ts": 'export { parse } from "./core/parse.js";\n', "src/core/parse.ts": 'import * as fs from "node:fs";\n/** Parse a file from disk. */\nexport function parse(p: string): string {\n  return fs.readFileSync(p, "utf8");\n}\n' } },
      "purity.core-io-boundary",
    );
    expect(inferred.status).toBe("warn");
    const configured = await check(
      {
        files: { "src/index.ts": 'import * as http from "http";\n/** Expose the http module for tests. */\nexport function start(): typeof http {\n  return http;\n}\n' },
        config: { quality: { coreModules: ["src"] } },
      },
      "purity.core-io-boundary",
    );
    expect(configured.status).toBe("warn");
    const disabled = await check(
      {
        files: { "src/index.ts": 'import * as http from "http";\n/** Expose the http module for tests. */\nexport function start(): typeof http {\n  return http;\n}\n' },
        config: { quality: { coreModules: ["src"], enforceCoreIoBoundary: false } },
      },
      "purity.core-io-boundary",
    );
    expect(disabled.status).toBe("pass");
  });
});

describe("types.honesty", () => {
  it("flags any, suppressions, non-null assertions, and double casts", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": [
            "/** Accept anything. */",
            "export function f(x: any): unknown {",
            "  // @ts-ignore",
            "  const y = x!.y;",
            "  // @ts-expect-error",
            "  return (x as unknown as { z: number }).z ?? y;",
            "}",
            "// @ts-nocheck",
            "",
          ].join("\n"),
        },
      },
      "types.honesty",
    );
    expect(res.status).toBe("warn");
    expect(res.message).toContain("explicit any");
    expect(res.message).toContain("non-null assertion");
    expect(res.message).toContain("double cast");
  });

  it("accepts explained @ts-expect-error and boolean negation", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": "/** Negate a flag safely. */\nexport function not(flag: boolean): boolean {\n  // @ts-expect-error intentional fixture for explained suppression\n  return !flag;\n}\n",
        },
      },
      "types.honesty",
    );
    expect(res.status).toBe("pass");
  });
});

describe("hygiene structure checks", () => {
  it("flags unused exports and orphan modules but not entry exports or allowlisted ones", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": 'export { used } from "./used.js";\n',
          "src/used.ts": "/** Used helper returning its input plus one. */\nexport function used(n: number): number {\n  return n + helper();\n}\nfunction helper(): number {\n  return 1;\n}\n/** Never referenced anywhere. */\nexport function deadHelper(): number {\n  return 2;\n}\n",
          "src/orphan.ts": "/** Orphan module. */\nexport function orphan(): number {\n  return 3;\n}\n",
        },
      },
      "hygiene.dead-exports",
    );
    expect(res.status).toBe("warn");
    expect(res.message).toContain("deadHelper");
    expect(res.message).toContain("orphan");
    const allowed = await check(
      {
        files: {
          "src/index.ts": 'export { used } from "./used.js";\n',
          "src/used.ts": "/** Used helper returning its input plus one. */\nexport function used(n: number): number {\n  return n + 1;\n}\n/** Never referenced anywhere. */\nexport function deadHelper(): number {\n  return 2;\n}\n",
        },
        config: { quality: { allowDeadExports: ["deadHelper"] } },
      },
      "hygiene.dead-exports",
    );
    expect(allowed.status).toBe("pass");
  });

  it("detects renamed copy-paste clones and ignores small files", async () => {
    const block = (a: string, v: string): string =>
      [
        `/** Normalize ${a} inputs. */`,
        `export function ${a}(items: readonly string[], limit: number): string[] {`,
        "  const out: string[] = [];",
        "  for (const item of items) {",
        `    const ${v} = item.trim();`,
        `    if (${v}.length === 0) continue;`,
        `    if (${v}.length > limit) {`,
        `      out.push(${v}.slice(0, limit));`,
        "    } else {",
        `      out.push(${v}.toLowerCase());`,
        "    }",
        "  }",
        "  return out.sort();",
        "}",
      ].join("\n");
    const res = await check(
      {
        files: {
          "src/index.ts": 'export { alpha } from "./alpha.js";\nexport { beta } from "./beta.js";\n',
          "src/alpha.ts": block("alpha", "trimmed") + "\n",
          "src/beta.ts": block("beta", "clean") + "\n",
        },
        config: { quality: { cloneWindowTokens: 40 } },
      },
      "hygiene.code-clones",
    );
    expect(res.status).toBe("warn");
    expect(res.message).toContain("duplicates");
    const small = await check({ files: { "src/index.ts": ONE } }, "hygiene.code-clones");
    expect(small.status).toBe("pass");
  });

  it("flags core modules importing CLI or adapter modules", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": 'export { core } from "./core.js";\n',
          "src/core.ts": 'import { render } from "./adapters.js";\n/** Core computation delegating outward. */\nexport function core(): string {\n  return render();\n}\n',
          "src/adapters.ts": 'import { core } from "./core.js";\n/** Render adapter output. */\nexport function render(): string {\n  return typeof core;\n}\n',
        },
      },
      "hygiene.dependency-direction",
    );
    expect(res.status).toBe("warn");
    expect(res.message).toContain("adapter");
  });
});

describe("resilience, tests, and supply chain", () => {
  it("flags untimed fetch, spawn, execFile and unbounded caller-path reads", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": [
            'import { spawn, execFile } from "node:child_process";',
            'import { readFileSync } from "node:fs";',
            "/** Run untimed operations for the fixture. */",
            "export async function run(inputPath: string): Promise<void> {",
            '  await fetch("https://example.invalid");',
            '  spawn("ls", []);',
            '  execFile("ls", [], () => undefined);',
            '  readFileSync(inputPath, "utf8");',
            "}",
            "",
          ].join("\n"),
        },
      },
      "resilience.bounded-resources",
    );
    expect(res.status).toBe("warn");
    expect(res.message).toContain("fetch()");
  });

  it("accepts fetch with signal and execFile with timeout", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": [
            'import { execFile } from "node:child_process";',
            "/** Run bounded operations for the fixture. */",
            "export async function run(signal: AbortSignal): Promise<void> {",
            '  await fetch("https://example.invalid", { signal });',
            '  execFile("ls", [], { timeout: 500 }, () => undefined);',
            "}",
            "",
          ].join("\n"),
        },
      },
      "resilience.bounded-resources",
    );
    expect(res.status).toBe("pass");
  });

  it("flags skipped tests, weak assertions, and real sleeps", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": ONE,
          "test/a.test.ts": [
            'import { expect, it } from "vitest";',
            'it.skip("later", () => { expect(1).toBe(1); });',
            'it("weak", () => { expect(1).toBeDefined(); });',
            'it("empty", () => { const x = 1; void x; });',
            'it("sleeps", async () => { await new Promise((r) => setTimeout(r, 250)); expect(1).toBe(1); });',
            "",
          ].join("\n"),
        },
      },
      "testing.honesty",
    );
    expect(res.status).toBe("warn");
    expect(res.message).toContain(".skip");
    expect(res.message).toContain("wall-clock");
  });

  it("flags phantom imports, install scripts, and dependency budget overruns", async () => {
    const phantom = await check(
      {
        files: { "src/index.ts": 'import leftPad from "left-pad";\n/** Return the pad function. */\nexport function pad(): unknown {\n  return leftPad;\n}\n' },
      },
      "supply-chain.hygiene",
    );
    expect(phantom.status).toBe("warn");
    expect(phantom.message).toContain("left-pad");
    const lifecycle = await check(
      {
        files: { "src/index.ts": ONE },
        pkg: { scripts: { postinstall: "node x.js" }, dependencies: { a: "1", b: "1" } },
        config: { quality: { maxRuntimeDependencies: 1 } },
      },
      "supply-chain.hygiene",
    );
    expect(lifecycle.status).toBe("warn");
    const declared = await check(
      {
        files: { "src/index.ts": 'import * as fs from "node:fs";\nimport pad from "left-pad";\n/** Return both imports. */\nexport function pad(): unknown {\n  return [fs, pad];\n}\n' },
        pkg: { dependencies: { "left-pad": "1.0.0" } },
      },
      "supply-chain.hygiene",
    );
    expect(declared.status).toBe("pass");
  });
});

describe("documentation hygiene", () => {
  it("flags missing headers, undocumented exports, parrot comments, and stale @param tags", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": [
            "/**",
            " * Adds.",
            " */",
            "export function adds(a: number, b: number): number {",
            "  return a + b;",
            "}",
            "export function undocumented(x: number): number {",
            "  return x;",
            "}",
            "/**",
            " * Scale a value.",
            " * @param factor multiplier",
            " * @param missing stale name",
            " */",
            "export function scale(value: number, factor: number): number {",
            "  return value * factor;",
            "}",
            "",
          ].join("\n"),
          "src/noheader.ts": 'import { adds } from "./index.js";\nexport const x = adds(1, 2);\n',
        },
      },
      "docs.api-jsdoc",
    );
    expect(res.status).toBe("warn");
    expect(res.message).toContain("parrot");
    expect(res.message).toContain("lacks JSDoc");
    expect(res.message).toContain("stale @param missing");
    expect(res.message).toContain("missing module-header");
  });

  it("flags commented-out code, untracked TODO markers, and magic numbers", async () => {
    const res = await check(
      {
        files: {
          "src/index.ts": [
            "/** Compute a bounded value. */",
            "export function compute(n: number): number {",
            "  // TODO clean this up",
            "  // const old = n * 3;",
            "  // return old + 1;",
            "  // TODO tracked in #42",
            "  if (n > 37) return n;",
            "  return n;",
            "}",
            "",
          ].join("\n"),
        },
      },
      "docs.comment-hygiene",
    );
    expect(res.status).toBe("warn");
    expect(res.message).toContain("commented-out code");
    expect(res.message).toContain("TODO");
    expect(res.message).toContain("magic number 37");
  });

  it("honors quality.disabled by skipping individual checks", async () => {
    const res = await check(
      {
        files: { "src/index.ts": ONE },
        config: { quality: { disabled: ["docs.api-jsdoc", "hygiene.code-clones"] } },
      },
      "docs.api-jsdoc",
    );
    expect(res.status).toBe("skip");
  });

  it("falls back to defaults when the quality config is malformed", async () => {
    const dir = writeRepo({ files: { "src/index.ts": ONE } });
    fs.writeFileSync(path.join(dir, "sovereign-standard.json"), "{ not json");
    const report = await auditRepo(dir);
    expect(report.checks.find((c) => c.id === "hygiene.code-clones")?.status).toBe("pass");
    fs.writeFileSync(path.join(dir, "sovereign-standard.json"), JSON.stringify({ quality: { cloneWindowTokens: -5, cliFiles: "x", enforceCoreIoBoundary: "no" } }));
    const again = await auditRepo(dir);
    expect(again.checks.find((c) => c.id === "purity.core-io-boundary")?.status).toBe("pass");
  });

  it("skips source checks when src/ has no code files", async () => {
    const res = await check({ files: { "README.md": "# fixture\n" } }, "purity.floating-promises");
    expect(res.status).toBe("skip");
  });
});

describe("docs.api-jsdoc on CRLF checkouts", () => {
  it("accepts a module header after a CRLF shebang line", async () => {
    const bin = "#!/usr/bin/env node\r\n/**\r\n * Executable entrypoint.\r\n */\r\nimport { one } from \"./index.js\";\r\nprocess.exitCode = one();\r\n";
    const res = await check(
      { files: { "src/index.ts": "/** Return the constant one. */\r\nexport function one(): number {\r\n  return 1;\r\n}\r\n", "src/bin.ts": bin } },
      "docs.api-jsdoc",
    );
    expect(res.status).toBe("pass");
  });
});
