import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeDesignFile, analyzeTsFile, auditRepo } from "../src/index.js";

const tmpDirs: string[] = [];

function mkRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-design-"));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Ousterhout design & anti-slop checks", () => {
  it("flags shallow modules with disproportionately thin exported APIs while ignoring barrels and types", () => {
    const shallowSrc = [
      "export function a(x: number): number { return x + 1; }",
      "export function b(x: number): number { return x + 2; }",
      "export function c(x: number): number { return x + 3; }",
      "export function d(x: number): number { return x + 4; }",
    ].join("\n");
    const analyzed = analyzeTsFile("src/shallow.ts", shallowSrc);
    const d = analyzeDesignFile("src/shallow.ts", analyzed.tokens, analyzed.summary);
    expect(d.isBarrel).toBe(false);
    expect(d.isTypeOnly).toBe(false);
    expect(d.exportedFnCount).toBe(4);
    expect(d.avgExportedFnLoc).toBeLessThanOrEqual(4);

    const barrelSrc = 'export { a } from "./a.js";\nexport { b } from "./b.js";\n';
    const barrelA = analyzeTsFile("src/index.ts", barrelSrc);
    expect(analyzeDesignFile("src/index.ts", barrelA.tokens, barrelA.summary).isBarrel).toBe(true);

    const typesSrc = "export interface Foo { readonly id: string; }\nexport type Bar = number;\n";
    const typesA = analyzeTsFile("src/models.ts", typesSrc);
    expect(analyzeDesignFile("src/models.ts", typesA.tokens, typesA.summary).isTypeOnly).toBe(true);
  });

  it("detects pure pass-through wrappers while allowing specializations and validations", () => {
    const src = [
      "function inner(a: string, b: number): string { return a + String(b); }",
      "export function pureWrapper(a: string, b: number): string {",
      "  return inner(a, b);",
      "}",
      "export async function asyncWrapper(a: string, b: number): Promise<string> {",
      "  return await inner(a, b);",
      "}",
      "export function presetHelper(a: string): string {",
      "  return inner(a, 42);",
      "}",
      "export function validatingHelper(a: string, b: number): string {",
      "  if (!a) throw new Error('empty');",
      "  return inner(a, b);",
      "}",
      "export function transformingHelper(a: string, b: number): string {",
      "  return inner(a.trim(), b);",
      "}",
    ].join("\n");
    const analyzed = analyzeTsFile("src/wrap.ts", src);
    const d = analyzeDesignFile("src/wrap.ts", analyzed.tokens, analyzed.summary);
    const names = d.passthroughWrappers.map((w) => w.name);
    expect(names).toEqual(["pureWrapper", "asyncWrapper"]);
  });

  it("detects public-API leakage: wildcard re-exports, internal paths, and untyped option bags", () => {
    const indexSrc = [
      'export * from "./helpers.js";',
      'export { secret } from "./internal/state.js";',
    ].join("\n");
    const idxA = analyzeTsFile("src/index.ts", indexSrc);
    const idxD = analyzeDesignFile("src/index.ts", idxA.tokens, idxA.summary);
    expect(idxD.apiLeakageIssues.length).toBe(2);

    const bagSrc = "export function runTask(opts: Record<string, unknown>): boolean { return Boolean(opts); }\n";
    const bagA = analyzeTsFile("src/runner.ts", bagSrc);
    const bagD = analyzeDesignFile("src/runner.ts", bagA.tokens, bagA.summary);
    expect(bagD.apiLeakageIssues.length).toBe(1);
    expect(bagD.apiLeakageIssues[0]?.reason).toContain("Record<string, unknown|any>");
  });

  it("enforces micro-file sprawl and ARCHITECTURE.md checks in auditRepo", async () => {
    const dir = mkRepo();
    for (let i = 1; i <= 6; i += 1) {
      fs.writeFileSync(
        path.join(dir, "src", `mod${String(i)}.ts`),
        `export function fn${String(i)}(x: number): number {\n  return x * ${String(i)};\n}\n`,
      );
    }
    const report = await auditRepo(dir);
    const micro = report.checks.find((c) => c.id === "design.micro-file-sprawl");
    const archDoc = report.checks.find((c) => c.id === "design.architecture-doc");
    expect(micro?.status).toBe("fail");
    expect(archDoc?.status).toBe("warn");

    fs.writeFileSync(
      path.join(dir, "ARCHITECTURE.md"),
      "# Architecture\n\n" + "Module boundaries and layer contracts. ".repeat(10),
    );
    const reportWithDoc = await auditRepo(dir, {
      design: { maxMicroFiles: { warn: 6, fail: 10 } },
    });
    expect(reportWithDoc.checks.find((c) => c.id === "design.architecture-doc")?.status).toBe("pass");
    expect(reportWithDoc.checks.find((c) => c.id === "design.micro-file-sprawl")?.status).toBe("pass");
  });

  it("skips design checks when src/ has no TS/JS files", async () => {
    const dir = mkRepo();
    const report = await auditRepo(dir);
    const designChecks = report.checks.filter((c) => c.category === "design");
    expect(designChecks.length).toBe(5);
    expect(designChecks.every((c) => c.status === "skip")).toBe(true);
  });
});
