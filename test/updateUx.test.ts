import { describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/cli.js";
import {
  BUILD_AGE_HINT_DAYS,
  buildAgeDays,
  buildAgeHintLine,
  parseIsoDateUtc,
  TOOL_RELEASE_DATE,
} from "../src/updateNotice.js";
import {
  applyUpdate,
  classifyInstallPath,
  detectInstallMode,
  detectLocalPackageManager,
  spawnTarget,
  upgradeCommandFor,
} from "../src/selfUpdate.js";
import type { CommandRunner } from "../src/selfUpdate.js";

const DAY = 86_400_000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function hintInput(overrides: Partial<Parameters<typeof buildAgeHintLine>[0]> = {}): Parameters<typeof buildAgeHintLine>[0] {
  return {
    toolName: "sovereign-repo-standard",
    version: "0.6.0",
    releaseDate: "2026-01-01",
    now: new Date("2026-06-01T00:00:00Z"),
    isStderrTty: true,
    argv: ["audit", "."],
    env: {},
    ...overrides,
  };
}

describe("offline build-age hint", () => {
  it("bakes the 0.6.0 release date", () => {
    expect(TOOL_RELEASE_DATE).toBe("2026-12-24");
    expect(BUILD_AGE_HINT_DAYS).toBe(90);
  });

  it("stays silent when the build is at most 90 days old", () => {
    expect(buildAgeHintLine(hintInput({ now: new Date("2026-04-01T00:00:00Z") }))).toBeNull();
    expect(buildAgeHintLine(hintInput({ now: new Date("2026-01-01T00:00:00Z") }))).toBeNull();
    expect(buildAgeHintLine(hintInput({ now: new Date("2025-01-01T00:00:00Z") }))).toBeNull();
  });

  it("prints exactly one neutral line on an interactive stderr after 90 days", () => {
    const line = buildAgeHintLine(hintInput({ now: new Date(Date.UTC(2026, 0, 1) + 91 * DAY) }));
    expect(line).toBe(
      'Note: sovereign-repo-standard 0.6.0 is over 90 days old. Run "sovereign-repo-standard check-update" for local release notes, or "sovereign-repo-standard update" to upgrade.',
    );
    expect(line?.includes("\n")).toBe(false);
  });

  it.each([
    ["non-TTY stderr", { isStderrTty: false }],
    ["CI=true", { env: { CI: "true" } }],
    ["CI=1", { env: { CI: "1" } }],
    ["NO_UPDATE_NOTIFIER=1", { env: { NO_UPDATE_NOTIFIER: "1" } }],
    ["--json", { argv: ["audit", ".", "--json"] }],
    ["--quiet", { argv: ["audit", ".", "--quiet"] }],
    ["--format=json", { argv: ["audit", ".", "--format=json"] }],
  ])("is suppressed for %s even when the build is old", (_label, overrides) => {
    expect(buildAgeHintLine(hintInput(overrides))).toBeNull();
  });

  it("does not treat CI=false or CI=0 or empty NO_UPDATE_NOTIFIER as suppression", () => {
    expect(buildAgeHintLine(hintInput({ env: { CI: "false", NO_UPDATE_NOTIFIER: "" } }))).not.toBeNull();
    expect(buildAgeHintLine(hintInput({ env: { CI: "0" } }))).not.toBeNull();
  });

  it.each(["", "yesterday", "2026-1-1", "2026-02-30", "2026-13-01", "2026-00-10", "2026-01-01T00:00:00Z", "\u0662\u0660\u0662\u0666-01-01"])(
    "falls back to silence for malformed release date %j",
    (releaseDate) => {
      expect(buildAgeHintLine(hintInput({ releaseDate }))).toBeNull();
      expect(buildAgeDays(releaseDate, new Date())).toBeNull();
    },
  );

  it("falls back to silence for an invalid now date", () => {
    expect(buildAgeHintLine(hintInput({ now: new Date("not a date") }))).toBeNull();
  });

  it("parses strict ISO dates as UTC", () => {
    expect(parseIsoDateUtc("2026-12-24")).toBe(Date.UTC(2026, 11, 24));
    expect(parseIsoDateUtc("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
    expect(parseIsoDateUtc("2026-02-29")).toBeNull();
  });
});

describe("install-mode detection", () => {
  const noFiles = (): boolean => false;
  const identity = (p: string): string => p;

  it.each([
    ["/home/u/.npm/_npx/1a2b/node_modules/sovereign-repo-standard/dist/bin.js", "npx"],
    ["C:\\Users\\u\\AppData\\Local\\npm-cache\\_npx\\abc\\node_modules\\sovereign-repo-standard\\dist\\bin.js", "npx"],
    ["/home/u/.local/share/pnpm/global/5/.pnpm/sovereign-repo-standard@0.6.0/node_modules/sovereign-repo-standard/dist/bin.js", "global-pnpm"],
    ["/home/u/Library/pnpm/global/5/node_modules/sovereign-repo-standard/dist/bin.js", "global-pnpm"],
    ["/home/u/.config/yarn/global/node_modules/sovereign-repo-standard/dist/bin.js", "global-yarn"],
    ["C:\\Users\\u\\AppData\\Local\\Yarn\\Data\\global\\node_modules\\sovereign-repo-standard\\dist\\bin.js", "global-yarn"],
    ["/home/u/.bun/install/global/node_modules/sovereign-repo-standard/dist/bin.js", "global-bun"],
  ])("classifies %s as %s", (p, mode) => {
    expect(detectInstallMode({ scriptPath: p, env: {}, realpath: identity, exists: noFiles, platform: "linux" })).toBe(mode);
  });

  it("classifies npm global installs on Unix and Windows", () => {
    const unix = "/usr/local/lib/node_modules/sovereign-repo-standard/dist/bin.js";
    expect(detectInstallMode({ scriptPath: unix, env: {}, realpath: identity, exists: noFiles, platform: "linux" })).toBe("global-npm");
    const win = "C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\sovereign-repo-standard\\dist\\bin.js";
    const winExists = (p: string): boolean => !p.toLowerCase().includes("\\npm\\package.json");
    expect(detectInstallMode({ scriptPath: win, env: {}, realpath: identity, exists: winExists, platform: "win32" })).toBe("global-npm");
  });

  it("uses npm_config_prefix only when the path sits directly in the prefix node_modules", () => {
    const prefix = "/opt/custom";
    const g = "/opt/custom/lib/node_modules/sovereign-repo-standard/dist/bin.js";
    expect(detectInstallMode({ scriptPath: g, env: { npm_config_prefix: prefix }, realpath: identity, exists: noFiles })).toBe("global-npm");
    const project = "/opt/custom/code/app/node_modules/sovereign-repo-standard/dist/bin.js";
    const exists = (p: string): boolean => p === "/opt/custom/code/app/package.json";
    expect(detectInstallMode({ scriptPath: project, env: { npm_config_prefix: prefix }, realpath: identity, exists })).toBe("local");
  });

  it("classifies project-local node_modules (npm and pnpm layouts) as local", () => {
    const exists = (p: string): boolean => p === "/repo/app/package.json";
    const npmLocal = "/repo/app/node_modules/sovereign-repo-standard/dist/bin.js";
    const pnpmLocal = "/repo/app/node_modules/.pnpm/sovereign-repo-standard@0.6.0/node_modules/sovereign-repo-standard/dist/bin.js";
    expect(detectInstallMode({ scriptPath: npmLocal, env: {}, realpath: identity, exists, platform: "linux" })).toBe("local");
    expect(detectInstallMode({ scriptPath: pnpmLocal, env: {}, realpath: identity, exists, platform: "linux" })).toBe("local");
  });

  it("treats a source checkout as local and missing paths as unknown", () => {
    const exists = (p: string): boolean => p === "/repo/srs/package.json";
    expect(detectInstallMode({ scriptPath: "/repo/srs/dist/bin.js", env: {}, realpath: identity, exists })).toBe("local");
    expect(detectInstallMode({ scriptPath: "/nowhere/bin.js", env: {}, realpath: identity, exists: noFiles })).toBe("unknown");
    expect(detectInstallMode({ scriptPath: undefined, env: {} })).toBe("unknown");
    expect(detectInstallMode({ scriptPath: "", env: {} })).toBe("unknown");
  });

  it("resolves symlinks before classifying and tolerates realpath failures", () => {
    const link = "/repo/app/node_modules/.bin/sovereign-repo-standard";
    const realpath = (): string => "/home/u/.npm/_npx/zz/node_modules/sovereign-repo-standard/dist/bin.js";
    expect(detectInstallMode({ scriptPath: link, env: {}, realpath, exists: noFiles })).toBe("npx");
    const broken = (): string => {
      throw new Error("ENOENT");
    };
    expect(detectInstallMode({ scriptPath: "/nowhere/x.js", env: {}, realpath: broken, exists: noFiles })).toBe("unknown");
  });

  it("returns null from classifyInstallPath for unmarked paths", () => {
    expect(classifyInstallPath("/repo/app/node_modules/x/dist/bin.js")).toBeNull();
  });

  it("detects the local package manager from lockfiles", () => {
    const mk = (locks: string[]) => (p: string): boolean =>
      p === "/repo/app/package.json" || locks.some((l) => p === "/repo/app/" + l);
    const local = "/repo/app/node_modules/sovereign-repo-standard/dist/bin.js";
    expect(detectLocalPackageManager(local, mk([]), "linux")).toBe("npm");
    expect(detectLocalPackageManager(local, mk(["pnpm-lock.yaml"]), "linux")).toBe("pnpm");
    expect(detectLocalPackageManager(local, mk(["yarn.lock"]), "linux")).toBe("yarn");
    expect(detectLocalPackageManager(local, mk(["bun.lockb"]), "linux")).toBe("bun");
    expect(detectLocalPackageManager(undefined, mk([]), "linux")).toBe("npm");
    expect(detectLocalPackageManager("/repo/app/dist/bin.js", mk(["yarn.lock"]), "linux")).toBe("yarn");
  });

  it("builds exact upgrade commands per mode", () => {
    expect(upgradeCommandFor("global-npm", "pkg", "npm").command).toBe("npm install -g pkg@latest");
    expect(upgradeCommandFor("global-pnpm", "pkg", "npm").command).toBe("pnpm add -g pkg@latest");
    expect(upgradeCommandFor("global-yarn", "pkg", "npm").command).toBe("yarn global add pkg@latest");
    expect(upgradeCommandFor("global-bun", "pkg", "npm").command).toBe("bun add -g pkg@latest");
    expect(upgradeCommandFor("npx", "pkg", "npm").command).toBe("npx pkg@latest");
    expect(upgradeCommandFor("local", "pkg", "pnpm").command).toBe("pnpm add -D pkg@latest");
    expect(upgradeCommandFor("unknown", "pkg", "yarn").command).toBe("yarn add -D pkg@latest");
    expect(upgradeCommandFor("local", "pkg", "bun").command).toBe("bun add -d pkg@latest");
  });

  it("spawns package managers without a shell on every platform", () => {
    expect(spawnTarget("npm", ["install", "-g", "x"], "linux")).toEqual({ file: "npm", args: ["install", "-g", "x"] });
    expect(spawnTarget("npm", ["install"], "win32")).toEqual({ file: "cmd.exe", args: ["/d", "/s", "/c", "npm.cmd", "install"] });
  });
});

describe("applyUpdate", () => {
  it("runs the global upgrade only for global installs without dry-run", () => {
    const runner = vi.fn<CommandRunner>(() => ({ status: 0, stdout: "", stderr: "" }));
    const out = applyUpdate({ packageName: "sovereign-repo-standard", installMode: "global-npm", localManager: "npm", dryRun: false, runner, platform: "linux" });
    expect(out.applied).toBe(true);
    expect(runner).toHaveBeenCalledWith("npm", ["install", "-g", "sovereign-repo-standard@latest"]);
  });

  it("never runs anything for dry-run, local, npx, or unknown installs", () => {
    const runner = vi.fn<CommandRunner>(() => ({ status: 0, stdout: "", stderr: "" }));
    for (const installMode of ["local", "npx", "unknown"] as const) {
      const out = applyUpdate({ packageName: "p", installMode, localManager: "npm", dryRun: false, runner });
      expect(out.applied).toBe(false);
    }
    expect(applyUpdate({ packageName: "p", installMode: "global-pnpm", localManager: "npm", dryRun: true, runner }).applied).toBe(false);
    expect(runner).not.toHaveBeenCalled();
  });

  it("reports runner failures", () => {
    const runner: CommandRunner = () => ({ status: 243, stdout: "", stderr: "EACCES permission denied" });
    const out = applyUpdate({ packageName: "p", installMode: "global-npm", localManager: "npm", dryRun: false, runner, platform: "linux" });
    expect(out.applied).toBe(false);
    expect(out.error).toContain("EACCES");
    const silent: CommandRunner = () => ({ status: 2, stdout: "", stderr: "" });
    expect(applyUpdate({ packageName: "p", installMode: "global-yarn", localManager: "npm", dryRun: false, runner: silent }).error).toContain("exit code 2");
  });
});

interface Captured {
  readonly io: Parameters<typeof runCli>[1];
  readonly out: () => string;
  readonly err: () => string;
}

function capture(overrides: Partial<Parameters<typeof runCli>[1]> = {}): Captured {
  let out = "";
  let err = "";
  const io = {
    stdout: (c: string) => {
      out += c;
    },
    stderr: (c: string) => {
      err += c;
    },
    isInteractive: false,
    isCi: true,
    version: "0.6.0",
    env: {},
    ...overrides,
  };
  return { io, out: () => out, err: () => err };
}

const registry = (version: string) => async () => ({ ok: true, status: 200, json: async () => ({ version }) });
const GLOBAL_SCRIPT = "/usr/local/lib/node_modules/sovereign-repo-standard/dist/bin.js";
const okRunner = (): CommandRunner => () => ({ status: 0, stdout: "", stderr: "" });

describe("update commands", () => {
  it("lists both commands in --help", async () => {
    const c = capture();
    expect(await runCli(["--help"], c.io)).toBe(0);
    expect(c.out()).toContain("check-update [--from <ver>] [--to <ver>] [--changelog <path>] [--json]");
    expect(c.out()).toContain("update [--apply] [--dry-run] [--json]");
  });

  it("plain check-update never runs a package manager even for global installs", async () => {
    const runner = vi.fn<CommandRunner>(okRunner());
    const fetchFn = vi.fn(registry("9.9.9"));
    const c = capture({
      fetchFn,
      scriptPath: GLOBAL_SCRIPT,
      commandRunner: runner,
      changelogMarkdown: "## [0.7.0] - 2026-12-24\n### Features\n- Notes\n",
    });
    expect(await runCli(["check-update"], c.io)).toBe(0);
    expect(c.out()).toContain("Local changelog notes:");
    expect(runner).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([["update"], ["update", "--apply"]])("upgrades a global install for %j", async (...args) => {
    const runner = vi.fn<CommandRunner>(okRunner());
    const c = capture({ fetchFn: registry("9.9.9"), scriptPath: GLOBAL_SCRIPT, commandRunner: runner });
    expect(await runCli(args, c.io)).toBe(0);
    expect(runner).toHaveBeenCalledTimes(1);
    expect(c.out()).toContain("npm install -g sovereign-repo-standard@latest");
  });

  it("previews without running on --dry-run", async () => {
    const runner = vi.fn<CommandRunner>(okRunner());
    const c = capture({ fetchFn: registry("9.9.9"), scriptPath: GLOBAL_SCRIPT, commandRunner: runner });
    expect(await runCli(["update", "--dry-run"], c.io)).toBe(0);
    expect(c.out()).toContain("Dry run: would run: npm install -g sovereign-repo-standard@latest");
    expect(runner).not.toHaveBeenCalled();
  });

  it("reports up to date and never upgrades when already latest", async () => {
    const runner = vi.fn<CommandRunner>(okRunner());
    const c = capture({ fetchFn: registry("0.6.0"), scriptPath: GLOBAL_SCRIPT, commandRunner: runner });
    expect(await runCli(["update"], c.io)).toBe(0);
    expect(c.out()).toContain("is up to date");
    const j = capture({ fetchFn: registry("0.5.0"), scriptPath: GLOBAL_SCRIPT, commandRunner: runner });
    expect(await runCli(["update", "--json"], j.io)).toBe(0);
    expect(JSON.parse(j.out())).toMatchObject({ updateAvailable: false });
    expect(runner).not.toHaveBeenCalled();
  });

  it("never mutates a real project-local install and prints the copy-paste command", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-local-"));
    try {
      const pkgDir = path.join(dir, "node_modules", "sovereign-repo-standard", "dist");
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, "bin.js"), "");
      const manifest = JSON.stringify({ name: "app", devDependencies: { "sovereign-repo-standard": "0.6.0" } });
      fs.writeFileSync(path.join(dir, "package.json"), manifest);
      const lock = JSON.stringify({ lockfileVersion: 3, packages: {} });
      fs.writeFileSync(path.join(dir, "package-lock.json"), lock);
      const runner = vi.fn<CommandRunner>(okRunner());
      const scriptPath = path.join(pkgDir, "bin.js");
      const c = capture({ fetchFn: registry("9.9.9"), scriptPath, commandRunner: runner });
      expect(await runCli(["update"], c.io)).toBe(0);
      expect(c.out()).toContain("install: local");
      expect(c.out()).toContain("npm install -D sovereign-repo-standard@latest");
      const j = capture({ fetchFn: registry("9.9.9"), scriptPath, commandRunner: runner });
      expect(await runCli(["update", "--json"], j.io)).toBe(0);
      const parsed = JSON.parse(j.out()) as { update: { applied: boolean; installMode: string } };
      expect(parsed.update).toMatchObject({ applied: false, installMode: "local" });
      expect(runner).not.toHaveBeenCalled();
      expect(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8")).toBe(lock);
      expect(fs.readFileSync(path.join(dir, "package.json"), "utf8")).toBe(manifest);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prints the npx command for npx cache installs", async () => {
    const runner = vi.fn<CommandRunner>(okRunner());
    const scriptPath = "/home/u/.npm/_npx/abc/node_modules/sovereign-repo-standard/dist/bin.js";
    const c = capture({ fetchFn: registry("9.9.9"), scriptPath, commandRunner: runner });
    expect(await runCli(["update"], c.io)).toBe(0);
    expect(c.out()).toContain("npx sovereign-repo-standard@latest");
    expect(runner).not.toHaveBeenCalled();
  });

  it("reports upgrade failures with exit 1", async () => {
    const runner: CommandRunner = () => ({ status: 1, stdout: "", stderr: "EACCES" });
    const c = capture({ fetchFn: registry("9.9.9"), scriptPath: GLOBAL_SCRIPT, commandRunner: runner });
    expect(await runCli(["update"], c.io)).toBe(1);
    expect(c.err()).toContain("Update failed");
    const j = capture({ fetchFn: registry("9.9.9"), scriptPath: GLOBAL_SCRIPT, commandRunner: runner });
    expect(await runCli(["update", "--json"], j.io)).toBe(1);
    expect((JSON.parse(j.out()) as { update: { error: string } }).update.error).toContain("EACCES");
  });

  it("surfaces registry errors without upgrading", async () => {
    const runner = vi.fn<CommandRunner>(okRunner());
    const fetchFn = async (): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> => ({ ok: false, status: 503, json: async () => ({}) });
    const c = capture({ fetchFn, scriptPath: GLOBAL_SCRIPT, commandRunner: runner });
    expect(await runCli(["update"], c.io)).toBe(1);
    expect(c.err()).toContain("Update check failed");
    const j = capture({ fetchFn, commandRunner: runner });
    expect(await runCli(["update", "--json"], j.io)).toBe(1);
    expect(runner).not.toHaveBeenCalled();
  });

  it("rejects unknown options on update and check-update", async () => {
    const c = capture({ fetchFn: registry("9.9.9") });
    expect(await runCli(["update", "--force"], c.io)).toBe(2);
    expect(c.err()).toContain("Unknown option for update: --force");
    const d = capture({ fetchFn: registry("9.9.9") });
    expect(await runCli(["check-update", "--dry-run"], d.io)).toBe(2);
    expect(d.err()).toContain("Unknown option for check-update: --dry-run");
    const apply = capture({ fetchFn: registry("9.9.9") });
    expect(await runCli(["check-update", "--apply"], apply.io)).toBe(2);
  });

  it("queries npm only for update, never for check-update or other commands", async () => {
    const fetchFn = vi.fn(registry("9.9.9"));
    for (const args of [["--version"], ["--help"], ["checklist"], ["check-update"], ["audit", "."]]) {
      await runCli(args, capture({ fetchFn, changelogMarkdown: "## [0.7.0] - 2026-12-24\n### Features\n- Notes\n" }).io);
    }
    expect(fetchFn).not.toHaveBeenCalled();
  }, 60_000);
});

describe("red-team: update command hardening", () => {
  it("never passes shell metacharacters or user arguments to the runner", async () => {
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const runner: CommandRunner = (file, args) => {
      calls.push({ file, args });
      return { status: 0, stdout: "", stderr: "" };
    };
    const evil = "9.9.9; rm -rf / && $(touch pwned) `id` | cat";
    const c = capture({ fetchFn: registry(evil), scriptPath: GLOBAL_SCRIPT, commandRunner: runner });
    await runCli(["update"], c.io);
    for (const call of calls) {
      expect(["npm", "pnpm", "yarn", "bun", "cmd.exe"]).toContain(call.file);
      for (const a of call.args) expect(a).not.toMatch(/[;&|$`]/);
    }
  });

  it("uses no shell and no network or state APIs in the update modules", () => {
    const notice = fs.readFileSync(path.join(root, "src", "updateNotice.ts"), "utf8");
    expect(notice).not.toMatch(/fetch|node:http|node:net|child_process|writeFile|setInterval|setTimeout/);
    const self = fs.readFileSync(path.join(root, "src", "selfUpdate.ts"), "utf8");
    expect(self).toContain("shell: false");
    expect(self).not.toMatch(/shell:\s*true|execSync\(|\bexec\(/);
  });

  it("does not write state files when the built CLI runs", () => {
    const bin = path.join(root, "dist", "bin.js");
    if (!fs.existsSync(bin)) return;
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "srs-home-"));
    try {
      const env = { ...process.env, HOME: home, USERPROFILE: home, CI: "true" };
      const res = spawnSync(process.execPath, [bin, "--version"], { encoding: "utf8", env });
      expect(res.status).toBe(0);
      expect(res.stderr).toBe("");
      expect(fs.readdirSync(home)).toEqual([]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
