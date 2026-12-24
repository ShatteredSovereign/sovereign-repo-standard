import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  analyzeImportGraph,
  analyzeTsFile,
  auditRepo,
  extractRelativeImports,
  tokenizeTs,
} from "../src/index.js";

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "srs-arch-"));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("architecture, complexity, import graph, and config overrides", () => {
  it("detects god file LOC (> 300 warn, > 450 fail)", async () => {
    const dir = makeTmpDir();
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    const lines = Array.from({ length: 460 }, (_, i) => `export const c${String(i)} = ${String(i)};`).join("\n");
    fs.writeFileSync(path.join(dir, "src", "god.ts"), lines + "\n");

    const rep = await auditRepo(dir);
    expect(rep.checks.find((c) => c.id === "architecture.file-loc")?.status).toBe("fail");
    expect(rep.metrics?.maxFileLoc).toBe(460);

    // Override threshold via sovereign-standard.json
    fs.writeFileSync(
      path.join(dir, "sovereign-standard.json"),
      JSON.stringify({ thresholds: { fileLoc: { warn: 500, fail: 600 } } }),
    );
    const overridden = await auditRepo(dir);
    expect(overridden.checks.find((c) => c.id === "architecture.file-loc")?.status).toBe("pass");
  });

  it("detects long functions, excessive params, deep nesting, high cyclomatic & cognitive complexity", async () => {
    const dir = makeTmpDir();
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    const bodyLines = Array.from({ length: 85 }, (_, i) => `  total += ${String(i)};`).join("\n");
    const complexSrc = `
export function monster(a: number, b: number, c: number, d: number, e: number, f: number, g: number): number {
  let total = a + b + c + d + e + f + g;
  if (a > 0) {
    for (let i = 0; i < b; i += 1) {
      if ((c > 0 && d > 0) || (e > 0 && f > 0) || (g > 0 ?? a > 0)) {
        while (g > 0) {
          if (total > 10) {
            total += g > 1 ? 1 : 0;
          } else if (total < 0) {
            total -= 1;
          } else {
            total += 2;
          }
          g -= 1;
        }
      }
    }
  }
${bodyLines}
  return total;
}
`;
    fs.writeFileSync(path.join(dir, "src", "monster.ts"), complexSrc);

    const rep = await auditRepo(dir);
    const byId = new Map(rep.checks.map((c) => [c.id, c]));
    expect(byId.get("architecture.function-loc")?.status).toBe("fail");
    expect(byId.get("architecture.param-count")?.status).toBe("fail");
    expect(byId.get("architecture.nesting-depth")?.status).toBe("fail");
    expect(byId.get("architecture.cyclomatic-complexity")?.status).toBe("fail");
    expect(byId.get("architecture.cognitive-complexity")?.status).toBe("fail");
    expect(rep.metrics?.maxParams).toBe(7);
    expect(rep.metrics?.maxNestingDepth).toBeGreaterThanOrEqual(5);
    expect(rep.metrics?.maxCyclomatic).toBeGreaterThan(12);
    expect(rep.metrics?.maxCognitive).toBeGreaterThan(12);
  });

  it("handles TS this parameter, generics, destructuring, arrow functions, and methods accurately", () => {
    const src = `
export function withThis(this: unknown, opts: { a: number; b: number }, map: Map<string, number>): number {
  return map.size + opts.a + opts.b;
}
export const arrowFn = (x: number, y: number): number => {
  return x > 0 ? x + y : y;
};
export class Box {
  compute(a: number, b: number): number {
    switch (a) {
      case 1: return b;
      case 2: return b * 2;
      default: return 0;
    }
  }
}
`;
    const res = analyzeTsFile("src/sample.ts", src);
    const byName = new Map(res.summary.functions.map((f) => [f.name, f]));
    expect(byName.get("withThis")?.params).toBe(2);
    expect(byName.get("arrowFn")?.params).toBe(2);
    expect(byName.get("arrowFn")?.cyclomatic).toBe(2);
    expect(byName.get("arrowFn")?.cognitive).toBe(1);
    expect(byName.get("compute")?.cyclomatic).toBe(3);
    expect(byName.get("compute")?.cognitive).toBe(1);
  });

  it("detects circular imports, excessive fan-out, and layer boundary violations", async () => {
    const dir = makeTmpDir();
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "a.ts"), 'import { b } from "./b.js";\nexport const a = b + 1;\n');
    fs.writeFileSync(path.join(dir, "src", "b.ts"), 'import { a } from "./a.js";\nexport const b = a + 1;\n');
    fs.writeFileSync(path.join(dir, "src", "cli.ts"), "export function run(): void { process.exit(0); }\n");
    fs.writeFileSync(
      path.join(dir, "src", "lib.ts"),
      'import { run } from "./cli.js";\nexport function bad(): void { run(); process.exit(1); }\n',
    );

    const rep = await auditRepo(dir);
    const byId = new Map(rep.checks.map((c) => [c.id, c]));
    expect(byId.get("architecture.circular-imports")?.status).toBe("fail");
    expect(rep.metrics?.circularImports.length).toBeGreaterThanOrEqual(1);
    expect(byId.get("architecture.layer-boundaries")?.status).toBe("fail");
    expect(byId.get("architecture.layer-boundaries")?.message).toContain("src/lib.ts");
    expect(byId.get("architecture.layer-boundaries")?.message).not.toContain("src/cli.ts:");
  });

  it("resolves index imports and handles 3-node cycles deterministically", () => {
    const files = ["src/x.ts", "src/y/index.ts", "src/z.ts"];
    const imports = new Map<string, readonly string[]>([
      ["src/x.ts", extractRelativeImports(tokenizeTs('import "./y";').tokens)],
      ["src/y/index.ts", extractRelativeImports(tokenizeTs('export * from "../z.js";').tokens)],
      ["src/z.ts", extractRelativeImports(tokenizeTs('const m = import("./x.js");').tokens)],
    ]);
    const graph = analyzeImportGraph(files, imports);
    expect(graph.cycles).toHaveLength(1);
    expect(graph.cycles[0]).toEqual(["src/x.ts", "src/y/index.ts", "src/z.ts", "src/x.ts"]);
  });

  it("survives hostile/malformed/truncated TypeScript inputs without crashing or hanging", () => {
    const hostileSamples = [
      'const s = "unterminated string\\',
      "/* unterminated block comment",
      "const t = `unterminated ${foo + { a: 1",
      "const r = /unterminated[abc",
      "{".repeat(400) + "if (a) {".repeat(100),
      "function broken(a, b, c",
      "const x = a / b / c; // division not regex",
    ];
    for (const sample of hostileSamples) {
      const res = analyzeTsFile("src/hostile.ts", sample);
      expect(res.summary.codeLines).toBeGreaterThanOrEqual(0);
    }
  });
});
