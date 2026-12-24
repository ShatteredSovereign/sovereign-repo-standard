import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditRepo } from "../src/audit.js";
import { findCommentHygieneIssues } from "../src/quality/comments.js";
import { findPhantomImports } from "../src/quality/supplyChain.js";
import { tokenizeTs } from "../src/analyzer/tokenizer.js";
import type { RepoModel, SourceUnit } from "../src/quality/model.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function unitOf(file: string, source: string): SourceUnit {
  const lex = tokenizeTs(source);
  return { file, source, tokens: lex.tokens, comments: lex.comments };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("v0.4.1 false-positive fixes", () => {
  it("allows ambient vscode import when engines.vscode or @types/vscode is declared", () => {
    const unit = unitOf("src/extension.ts", 'import * as vscode from "vscode";\nexport const x = vscode;\n');
    const withEngine: RepoModel = {
      src: [unit],
      tests: [],
      pkg: { name: "ext", engines: { vscode: "^1.85.0" } },
      entryFiles: new Set(["src/extension.ts"]),
      roles: new Map([["src/extension.ts", "entry"]]),
    };
    const withTypes: RepoModel = {
      ...withEngine,
      pkg: { name: "ext", devDependencies: { "@types/vscode": "^1.85.0" } },
    };
    const withoutVscode: RepoModel = {
      ...withEngine,
      pkg: { name: "lib" },
    };
    expect(findPhantomImports(withEngine)).toEqual([]);
    expect(findPhantomImports(withTypes)).toEqual([]);
    expect(findPhantomImports(withoutVscode).map((h) => h.detail)).toEqual(["imports undeclared package vscode"]);
  });

  it("ignores numeric literal union members in TS type annotations while still catching runtime magic numbers", () => {
    const clean = unitOf(
      "src/types.ts",
      [
        "/** Angles. */",
        "export type Angle = 0 | 90 | 180 | 270;",
        "/** Page options. */",
        "export interface PageOpts { readonly rotate: 0 | 90 | 180 | 270; }",
        "export function normalize(a: 0 | 90 | 180 | 270): number { return a; }",
      ].join("\n"),
    );
    expect(findCommentHygieneIssues([clean])).toEqual([]);

    const dirty = unitOf(
      "src/runtime.ts",
      "/** Runtime. */\nexport function calc(x: number): number { return x * 42; }\n",
    );
    expect(findCommentHygieneIssues([dirty]).map((h) => h.detail)).toContain("magic number 42");
  });

  it("ignores fenced code blocks inside JSDoc @example comments while catching regular commented-out code", () => {
    const jsdocExample = unitOf(
      "src/example.ts",
      [
        "/**",
        " * Parse a stream.",
        " * @example",
        " * ```ts",
        " * const decoder = new TextDecoder();",
        " * let buf = \"\";",
        " * for await (const chunk of body) {",
        " *   buf = chunk;",
        " * }",
        " * ```",
        " */",
        "export function parse(): void {}",
      ].join("\n"),
    );
    expect(findCommentHygieneIssues([jsdocExample])).toEqual([]);

    const commentedOut = unitOf(
      "src/commented.ts",
      [
        "/** Module. */",
        "/*",
        "const old = 1;",
        "let other = 2;",
        "return old + other;",
        "*/",
        "export function ok(): number { return 1; }",
      ].join("\n"),
    );
    expect(findCommentHygieneIssues([commentedOut]).map((h) => h.detail)).toContain("commented-out code block");
  });

  it("treats colocated src/*.test.ts files as tests rather than production source", async () => {
    const root = makeTempDir("srs-colocated-");
    mkdirSync(path.join(root, "src"), { recursive: true });
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "colocated", version: "1.0.0", scripts: { test: "vitest run" } }));
    writeFileSync(path.join(root, "src", "core.ts"), "/** Core module. */\nexport function add(a: number, b: number): number { return a + b; }\n");
    writeFileSync(
      path.join(root, "src", "core.test.ts"),
      [
        'import { spawnSync } from "node:child_process";',
        'import { describe, expect, it } from "vitest";',
        'import { add } from "./core.js";',
        'describe("hostile redteam", () => {',
        '  it("adds", () => { expect(add(1, 2)).toBe(3); expect(typeof spawnSync).toBe("function"); });',
        "});",
      ].join("\n"),
    );
    const report = await auditRepo(root);
    const repro = report.checks.find((c) => c.id === "repro.tests-and-benchmarks");
    const sab = report.checks.find((c) => c.id === "security.sabotage-patterns");
    const redteam = report.checks.find((c) => c.id === "verification.redteam-tests");
    expect(repro?.status).not.toBe("fail");
    expect(sab?.status).toBe("pass");
    expect(redteam?.status).toBe("pass");
  });
});
