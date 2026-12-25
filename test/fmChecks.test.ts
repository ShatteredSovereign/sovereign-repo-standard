import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findPrototypePollutionSinks } from "../src/analyzer/prototypePollutionScan.js";
import { findShellInjectionSinks } from "../src/analyzer/shellInjectionScan.js";
import { tokenizeTs } from "../src/analyzer/tokenizer.js";
import { classifyActionRef } from "../src/checks/workflowPins.js";
import { auditRepo } from "../src/index.js";

const tempDirs: string[] = [];
const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1";

function makeRepo(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-fmchecks-"));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return dir;
}

async function statusOf(dir: string, id: string): Promise<string | undefined> {
  const report = await auditRepo(dir, { strict: true });
  return report.checks.find((c) => c.id === id)?.status;
}

function workflow(steps: string, permissions = "permissions:\n  contents: read\n"): string {
  return `name: CI\non: push\n${permissions}jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n${steps}`;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      try {
        fs.chmodSync(dir, 0o755);
      } catch {
        // Best-effort permission restore before cleanup.
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function shellHits(src: string): number {
  const lex = tokenizeTs(src);
  return findShellInjectionSinks(src, lex.tokens, lex.comments).length;
}

function protoHits(src: string): number {
  const lex = tokenizeTs(src);
  return findPrototypePollutionSinks(src, lex.tokens, lex.comments).length;
}

describe("FM-015 workflows.pinned-actions", () => {
  it("classifies immutable and mutable refs", () => {
    expect(classifyActionRef(`actions/checkout@${SHA}`)).toBeNull();
    expect(classifyActionRef(`actions/checkout@${SHA.toUpperCase()}`)).toBeNull();
    expect(classifyActionRef("./.github/actions/local")).toBeNull();
    expect(classifyActionRef("../shared/action")).toBeNull();
    expect(classifyActionRef(`docker://alpine@sha256:${"a".repeat(64)}`)).toBeNull();
    expect(classifyActionRef("docker://alpine:3.20")).not.toBeNull();
    expect(classifyActionRef("actions/checkout@v4")).not.toBeNull();
    expect(classifyActionRef("actions/checkout@v4.2.0")).not.toBeNull();
    expect(classifyActionRef("actions/checkout@main")).not.toBeNull();
    expect(classifyActionRef("actions/checkout")).not.toBeNull();
    expect(classifyActionRef(`actions/checkout@${SHA.slice(0, 12)}`)).not.toBeNull();
    expect(classifyActionRef(`actions/checkout@${SHA}0`)).not.toBeNull();
    expect(classifyActionRef("${{ matrix.action }}")).not.toBeNull();
  });

  it.each([
    "      - uses: actions/checkout@v4",
    "      - uses: actions/checkout@v4.2.0",
    "      - uses: actions/checkout@main",
    "      - uses: actions/checkout@master",
    `      - uses: actions/checkout@${SHA.slice(0, 7)}`,
    `      - uses: "actions/checkout@v4"`,
    "      - uses: 'actions/checkout@v4'",
    "      - { uses: actions/checkout@v4 }",
    "      - \"uses\": actions/checkout@v4",
    "      - uses:\n          actions/checkout@v4",
    "      - uses: docker://alpine:3.20",
    "      - uses: tj-actions/changed-files@v45",
    "      - uses: org/repo/.github/workflows/reuse.yml@v1",
  ])("fails mutable reference: %s", async (step) => {
    const dir = makeRepo({ ".github/workflows/ci.yml": workflow(`${step}\n      - run: npm ci\n`) });
    expect(await statusOf(dir, "workflows.pinned-actions")).toBe("fail");
  });

  it.each([
    `      - uses: actions/checkout@${SHA} # v7.0.1`,
    "      - uses: ./.github/actions/local",
    `      - uses: docker://ghcr.io/org/img@sha256:${"b".repeat(64)}`,
    `      - { uses: actions/checkout@${SHA} }`,
  ])("passes immutable reference: %s", async (step) => {
    const dir = makeRepo({ ".github/workflows/ci.yml": workflow(`${step}\n      - run: npm ci\n`) });
    expect(await statusOf(dir, "workflows.pinned-actions")).toBe("pass");
  });

  it("does not let a commented mutable ref or a SHA-looking comment spoof the result", async () => {
    const dir = makeRepo({
      ".github/workflows/ci.yml": workflow(`      # - uses: actions/checkout@v4\n      - uses: actions/checkout@${SHA} # was @v4\n      - run: npm ci\n`),
    });
    expect(await statusOf(dir, "workflows.pinned-actions")).toBe("pass");
  });

  it("fails closed when a workflow file is unreadable", async () => {
    if (process.platform === "win32" || process.getuid?.() === 0) return;
    const dir = makeRepo({ ".github/workflows/ci.yml": workflow(`      - uses: actions/checkout@${SHA}\n`) });
    const file = path.join(dir, ".github/workflows/ci.yml");
    fs.chmodSync(file, 0o000);
    try {
      expect(await statusOf(dir, "workflows.pinned-actions")).toBe("fail");
      expect(await statusOf(dir, "workflows.permissions")).toBe("fail");
    } finally {
      fs.chmodSync(file, 0o644);
    }
  });
});

describe("FM-015 workflows.permissions", () => {
  const step = `      - uses: actions/checkout@${SHA}\n      - run: npm ci\n`;

  it.each([
    "permissions: write-all\n",
    "permissions: \"write-all\"\n",
    "permissions:\n  contents: write\n",
    "permissions:\n  contents: read\n  id-token: write\n",
    "permissions: { contents: write }\n",
    "permissions: { contents: read, packages: write }\n",
    "\"permissions\": write-all\n",
    "",
    "jobs-only",
  ])("fails top-level write or missing top-level permissions: %j", async (perms) => {
    const body =
      perms === "jobs-only"
        ? `name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    permissions:\n      contents: read\n    steps:\n${step}`
        : workflow(step, perms);
    const dir = makeRepo({ ".github/workflows/ci.yml": body });
    expect(await statusOf(dir, "workflows.permissions")).toBe("fail");
  });

  it.each([
    "permissions: {}\n",
    "permissions: read-all\n",
    "permissions:\n  contents: read\n",
    "permissions: { contents: read }\n",
    "permissions:\n\n  contents: read\n  pull-requests: read\n",
  ])("passes least-privilege top-level permissions: %j", async (perms) => {
    const dir = makeRepo({ ".github/workflows/ci.yml": workflow(step, perms) });
    expect(await statusOf(dir, "workflows.permissions")).toBe("pass");
  });

  it("allows write scopes declared at job level only", async () => {
    const body = `name: Release\non: push\npermissions:\n  contents: read\njobs:\n  publish:\n    runs-on: ubuntu-latest\n    permissions:\n      contents: read\n      id-token: write\n    steps:\n${step}      - run: npm publish\n`;
    const dir = makeRepo({ ".github/workflows/release.yml": body, ".github/workflows/ci.yml": workflow(step) });
    expect(await statusOf(dir, "workflows.permissions")).toBe("pass");
  });

  it("ignores commented top-level write permissions", async () => {
    const dir = makeRepo({ ".github/workflows/ci.yml": workflow(step, "# permissions: write-all\npermissions:\n  contents: read\n") });
    expect(await statusOf(dir, "workflows.permissions")).toBe("pass");
  });
});

describe("FM-010 security.shell-injection", () => {
  const cp = 'import { exec, execSync } from "node:child_process";\n';
  it.each([
    `${cp}execSync(\`git log \${user}\`);`,
    `${cp}exec(userCmd);`,
    `${cp}exec("ls " + dir);`,
    `${cp}execSync(buildCommand());`,
    `${cp}exec();`,
    'import { exec as run } from "child_process";\nrun(cmd);',
    'import * as cp from "node:child_process";\ncp.execSync(cmd);',
    'import cp from "child_process";\ncp.exec(cmd);',
    'import cp, { spawn } from "child_process";\ncp["execSync"]?.(cmd);\nvoid spawn;',
    'const cp = require("child_process");\ncp.execSync(cmd);',
    'const { execSync: run } = require("node:child_process");\nrun(cmd);',
    'const { execSync } = require("child_process");\nexecSync(cmd);',
    'import * as cp from "child_process";\nconst run = cp.exec;\nrun(cmd);',
    'import { execSync } from "child_process";\nconst run = execSync;\nrun(cmd);',
    'require("child_process").execSync(cmd);',
    'import { spawn } from "child_process";\nspawn(cmd, args, { shell: true });',
    'import { spawnSync } from "child_process";\nspawnSync(cmd, { shell: "/bin/bash" });',
    'import { execFile } from "child_process";\nexecFile(cmd, [], { shell: useShell });',
    'import { execFileSync } from "child_process";\nexecFileSync(cmd, { shell });',
    'import { fork } from "child_process";\nfork(mod, [], { "shell": true });',
    'import { spawn } from "child_process";\nspawn(cmd, { cwd, shell: true });',
    `${cp}// shell-injection-ok:\nexecSync(cmd);`,
  ])("flags %j", (src) => {
    expect(shellHits(src)).toBeGreaterThan(0);
  });

  it.each([
    `${cp}execSync("git status");`,
    `${cp}exec('ls -la');`,
    `${cp}execSync(\`git status\`);`,
    `${cp}exec(("ls"));`,
    "const RE = /a/g;\nRE.exec(text);\npattern.exec(input);",
    'import { spawn } from "child_process";\nspawn("git", ["status"], { shell: false });',
    'import { execFileSync } from "child_process";\nexecFileSync("git", ["ls-files"]);',
    'function execSync(cmd: string) { return cmd; }\nexecSync(dynamic);',
    `${cp}// shell-injection-ok: command is built from a fixed allowlist\nexecSync(cmd);`,
    `${cp}execSync(cmd); // shell-injection-ok: constant from config enum`,
  ])("accepts %j", (src) => {
    expect(shellHits(src)).toBe(0);
  });

  it("fails the audit check and fails closed on unreadable source", async () => {
    const dir = makeRepo({ "src/run.ts": `${cp}export const out = execSync(cmd);\n` });
    expect(await statusOf(dir, "security.shell-injection")).toBe("fail");
    if (process.platform === "win32" || process.getuid?.() === 0) return;
    const file = path.join(dir, "src/run.ts");
    fs.chmodSync(file, 0o000);
    try {
      const report = await auditRepo(dir);
      const check = report.checks.find((c) => c.id === "security.shell-injection");
      expect(check?.status).toBe("fail");
      expect(check?.message).toContain("failing closed");
    } finally {
      fs.chmodSync(file, 0o644);
    }
  });

  it("fails closed on source truncated by maxFileBytes", async () => {
    const dir = makeRepo({ "src/big.ts": `${cp}${"// pad\n".repeat(50)}execSync(cmd);\n` });
    const report = await auditRepo(dir, { maxFileBytes: 64 });
    expect(report.checks.find((c) => c.id === "security.shell-injection")?.status).toBe("fail");
    expect(report.checks.find((c) => c.id === "security.prototype-pollution")?.status).toBe("fail");
  });

  it("skips when there is no src/ code and ignores test files", async () => {
    const empty = makeRepo({ "README.md": "# x\n" });
    expect(await statusOf(empty, "security.shell-injection")).toBe("skip");
    const tests = makeRepo({ "src/ok.ts": "export const a = 1;\n", "test/a.test.ts": `${cp}execSync(cmd);\n`, "src/types.d.ts": "export {};\n" });
    expect(await statusOf(tests, "security.shell-injection")).toBe("pass");
  });
});

describe("FM-014 security.prototype-pollution", () => {
  it.each([
    "function f(src: object, target: Record<string, unknown>) { for (const k in src) { target[k] = 1; } }",
    "function f(src: object, target: Record<string, unknown>) { for (const k of Object.keys(src)) { target[k] = 1; } }",
    "function f(src: object, target: Record<string, unknown>) { for (const [k, v] of Object.entries(src)) { target[k] = v; } }",
    "function f(src: object, target: Record<string, unknown>) { for (const k of Object.getOwnPropertyNames(src)) target[k] = 1; }",
    "function f(src: object, target: Record<string, unknown>) { for (const k of Reflect.ownKeys(src)) { target[k] = 1; } }",
    "function f(src: object, target: Record<string, unknown>) { Object.keys(src).forEach((k) => { target[k] = 1; }); }",
    "function f(src: object, target: Record<string, unknown>) { Object.entries(src).forEach(([k, v]) => { target[k] = v; }); }",
    "function f(src: object, target: Record<string, unknown>) { for (let k in src) { target[k.trim()] = 1; } }",
    "export function merge(target: any, src: any) { for (const key in src) { target[key] = src[key]; } }",
    "function deepMerge(t: any, s: any) { for (const k of Object.keys(s)) { if (isObj(s[k])) deepMerge(t[k] ??= {}, s[k]); else t[k] = s[k]; } }",
    "function deepSet(target: any, path: string[], v: unknown) { const key = path[0] as string; if (path.length === 1) { target[key] = v; return; } deepSet(target[key], path.slice(1), v); }",
    "const merge = (target: any, source: any) => { for (const k in source) { target[k] = source[k]; merge(target[k], source[k]); } };",
    "Object.prototype.polluted = true;",
    "Object.prototype[key] = 1;",
    "obj.__proto__.polluted = true;",
    "obj.__proto__ = payload;",
    'obj["__proto__"] = payload;',
    "Object.defineProperty(Object.prototype, 'x', { value: 1 });",
    "Object.setPrototypeOf(Object.prototype, evil);",
    "function f(src: object, target: Record<string, unknown>) { for (const k in src) { target[k] = 1; } } // prototype-pollution-ok:",
  ])("flags %j", (src) => {
    expect(protoHits(src)).toBeGreaterThan(0);
  });

  it.each([
    'function f(src: object, target: Record<string, unknown>) { for (const k of Object.keys(src)) { if (k === "__proto__" || k === "constructor" || k === "prototype") continue; target[k] = 1; } }',
    "function f(src: object) { const target: Record<string, unknown> = Object.create(null); for (const k in src) { target[k] = 1; } return target; }",
    'const keys = ["a", "b"] as const;\nfunction f(raw: Record<string, unknown>) { const out: Record<string, unknown> = {}; for (const key of keys) { out[key] = raw[key]; } return out; }',
    "const ids = new Int32Array(3);\nfor (let k = 0; k < 3; k += 1) { ids[k] = k; }",
    "function f(arr: number[]) { for (let i = 0; i < arr.length; i += 1) arr[i] = 1; }",
    "function f(m: Map<string, number>) { for (const k of Object.keys({})) { m.set(k, 1); } }",
    "function f(src: Record<string, unknown>) { const out: string[] = []; for (const [key, val] of Object.entries(src)) { out.push(key + String(val)); } return out; }",
    "function f(src: object, target: Record<string, unknown>) { for (const k in src) { target[k] = 1; } } // prototype-pollution-ok: target is a Map-backed null prototype record",
    "const proto = Object.prototype.toString;",
    "function f(o: any) { return o.__proto__ === null; }",
  ])("accepts %j", (src) => {
    expect(protoHits(src)).toBe(0);
  });

  it("fails the audit check on an unguarded merge", async () => {
    const dir = makeRepo({
      "src/merge.ts": "export function merge(t: any, s: any) { for (const k in s) { t[k] = s[k]; } return t; }\n",
    });
    expect(await statusOf(dir, "security.prototype-pollution")).toBe("fail");
  });

  it("fails closed on unreadable source", async () => {
    if (process.platform === "win32" || process.getuid?.() === 0) return;
    const dir = makeRepo({ "src/a.ts": "export const a = 1;\n" });
    const file = path.join(dir, "src/a.ts");
    fs.chmodSync(file, 0o000);
    try {
      expect(await statusOf(dir, "security.prototype-pollution")).toBe("fail");
    } finally {
      fs.chmodSync(file, 0o644);
    }
  });

  it("scans large generated input in linear time", () => {
    // Paired comparison: 4x the loops may take at most 8x as long (linear is 4x, quadratic 16x),
    // plus a fixed allowance. A wall-clock ceiling fails under coverage instrumentation.
    const make = (n: number): string =>
      "function f(src: any, t: any) {\n" + "  for (const k in src) { t[k] = src[k]; }\n".repeat(n) + "}\n";
    const time = (n: number): number => {
      const src = make(n);
      const t0 = performance.now();
      expect(protoHits(src)).toBe(n);
      return performance.now() - t0;
    };
    const small = time(1250);
    const large = time(5000);
    expect(large).toBeLessThan(small * 8 + 1000);
  }, 120_000);
});

describe("hostile-reviewer hardening regressions", () => {
  it.each([
    'import { createRequire } from "node:module";\nconst req = createRequire(import.meta.url);\nconst { execSync } = req("child_process");\nexecSync(cmd);',
    'import { exec } from "child_process";\nimport { promisify } from "util";\nconst pexec = promisify(exec);\nawait pexec(cmd);',
    'import * as cp from "node:child_process";\nimport { promisify } from "node:util";\nconst run = promisify(cp.exec);\nrun(cmd);',
    'import { spawn } from "child_process";\nspawn(cmd, { ...opts });',
    'import { spawn } from "child_process";\nspawn(cmd, { ["shell"]: true });',
    'const { execSync } = await import("node:child_process");\nexecSync(cmd);',
  ])("shell bypass is flagged: %j", (src) => {
    expect(shellHits(src)).toBeGreaterThan(0);
  });

  it("does not treat argument-array spreads as shell options", () => {
    expect(shellHits('import { execFileSync } from "child_process";\nexecFileSync(file, [...args], { timeout: 1 });')).toBe(0);
  });

  it.each([
    "function f(src, target) { for (const k in src) { Object.assign(target, { [k]: src[k] }); } }",
    "function f(src, target) { for (const k in src) { Object.defineProperty(target, k, { value: src[k] }); } }",
    "function f(src, target) { for (const k in src) { Reflect.set(target, k, src[k]); } }",
    "function f(src, target) { for (const k in src) { ({ [k]: target.x } = src); } }",
    "function f(src) { return Object.keys(src).reduce((acc, k) => { acc[k] = src[k]; return acc; }, {}); }",
    "function f(src, target) { for (const k in src) { target[k] ??= src[k]; } }",
    "function f(src, target) { for (const k in src) { target[k] += src[k]; } }",
    'Object["prototype"].x = 1;',
    'function f(src, target) { for (const k in src) { target[k] = src[k]; } return "__proto__"; }',
    'function f(src, target) { console.log("prototype chain"); for (const k in src) { target[k] = src[k]; } }',
    "function deepSet(t, keys, v) { const [k, ...rest] = keys; if (rest.length === 0) { t[k] = v; return; } deepSet(t[k] ??= {}, rest, v); }",
  ])("prototype-pollution bypass is flagged: %j", (src) => {
    expect(protoHits(src)).toBeGreaterThan(0);
  });

  it("does not flag computed literal properties keyed by fixed allowlists", () => {
    expect(protoHits('const keys = ["a"];\nfunction f(raw) { const out = {}; for (const k of keys) { Object.assign(out, { [k]: raw[k] }); } return out; }')).toBe(0);
  });

  it.each([
    'import { execSync } from "child_process";\nexecSync.call(null, user);',
    'import { execSync } from "child_process";\nexecSync.apply(null, [user]);',
    'import { execSync } from "child_process";\n(execSync)(user);',
    'import { execSync } from "child_process";\n(0, execSync)(user);',
    'import { execSync } from "child_process";\nconst run = execSync.bind(null);\nrun(user);',
    'import { execSync } from "child_process";\nexecSync.bind(null)(user);',
    'import * as cp from "child_process";\ncp.execSync.call(null, user);',
  ])("indirect shell invocation is flagged: %j", (src) => {
    expect(shellHits(src)).toBeGreaterThan(0);
  });

  it.each([
    'import { execSync } from "child_process";\nexecSync.call(null, "git status");',
    'import { execSync } from "child_process";\nexecSync.apply(null, ["git status"]);',
    'import { execSync } from "child_process";\nconst run = execSync.bind(null);\nrun("git status");',
  ])("static indirect shell invocation is accepted: %j", (src) => {
    expect(shellHits(src)).toBe(0);
  });

  it("flags Object.assign of a dynamic source inside object iteration", () => {
    expect(protoHits("function f(src, target) { for (const k in src) { Object.assign(target, src); } }")).toBeGreaterThan(0);
  });

  it("does not flag Object.assign of a fixed literal inside object iteration", () => {
    expect(protoHits("function f(src, target) { for (const k in src) { Object.assign(target, { a: 1 }); } }")).toBe(0);
  });

  it("does not treat a nested function mentioning __proto__ as a guard", () => {
    expect(protoHits('function f(src, target) { function note() { return "__proto__"; } for (const k in src) { target[k] = src[k]; } }')).toBeGreaterThan(0);
  });

  it.each([
    'const allowed = new Set(["a"]);\nfunction f(src, t) { for (const k in src) { if (!allowed.has(k)) continue; t[k] = src[k]; } }',
    'const allowed = ["a", "b"];\nfunction f(src, t) { for (const k in src) { if (!allowed.includes(k)) continue; t[k] = src[k]; } }',
  ])("literal allowlist membership guards the write: %j", (src) => {
    expect(protoHits(src)).toBe(0);
  });
});
