import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/cli.js";
import {
  checkUpdateFromChangelog,
  markVersionSeen as dismissWhatsNew,
  inspectSafeLocalPath,
  loadWhatsNewState,
  markVersionSeen,
  shouldShowWhatsNew,
} from "../src/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "dist", "bin.js");
const TSC = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
const tmpDirs: string[] = [];

function makeIo(): { io: CliIo; out: () => string; err: () => string } {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (chunk) => {
        out += chunk;
      },
      stderr: (chunk) => {
        err += chunk;
      },
      isInteractive: false,
      isCi: true,
      version: "0.7.0",
      changelogMarkdown: "## [0.7.0] - 2026-12-24\n### Features\n- Notes\n",
    },
    out: () => out,
    err: () => err,
  };
}

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function trySymlink(target: string, link: string): boolean {
  try {
    fs.symlinkSync(target, link);
    return true;
  } catch {
    return false;
  }
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("CLI unknown-flag exit-2 hardening", () => {
  it.each([
    [["audit", ".", "--bogus"], "Unknown option for audit: --bogus"],
    [["audit", ".", "-f"], "Unknown option for audit: -f"],
    [["pr-gate", ".", "--nope"], "Unknown option for pr-gate: --nope"],
    [["ratchet", "init", ".", "--wat"], "Unknown option for ratchet: --wat"],
    [["init", ".", "--secret"], "Unknown option for init: --secret"],
    [["checklist", "--all"], "Unknown option for checklist: --all"],
    [["check-update", "--apply"], "Unknown option for check-update: --apply"],
    [["update", "-x"], "Unknown option for update: -x"],
    [["whats-new", "--force"], "Unknown option for whats-new: --force"],
    [["feedback", "--nope"], "Unknown option for feedback: --nope"],
  ] as const)("exits 2 for %j", async (args, snippet) => {
    const captured = makeIo();
    expect(await runCli([...args], captured.io)).toBe(2);
    expect(captured.err()).toContain(snippet);
    expect(captured.out()).toBe("");
  });

  it("rejects trailing args after --help/--version, missing values, and extra positionals", async () => {
    const help = makeIo();
    expect(await runCli(["--help", "extra"], help.io)).toBe(2);
    expect(help.err()).toContain("Unexpected argument after --help");

    const version = makeIo();
    expect(await runCli(["--version", "extra"], version.io)).toBe(2);
    expect(version.err()).toContain("Unexpected argument after --version");

    const missing = makeIo();
    expect(await runCli(["check-update", "--from"], missing.io)).toBe(2);
    expect(missing.err()).toContain("Missing value for --from");

    const extra = makeIo();
    expect(await runCli(["checklist", "extra"], extra.io)).toBe(2);
    expect(extra.err()).toContain("Unexpected argument for checklist");
  });
});

describe("safe local paths and dismissible What's New", () => {
  it("refuses vault, .env, NUL, encoded traversal, and symlink targets", () => {
    const dir = tempDir("srs-path-");
    expect(inspectSafeLocalPath(path.join(dir, "vault", "state.json"), "state").ok).toBe(false);
    expect(inspectSafeLocalPath(path.join(dir, ".vault", "state.json"), "state").ok).toBe(false);
    expect(inspectSafeLocalPath(path.join(dir, ".sovereign", "vault", "state.json"), "state").ok).toBe(false);
    expect(inspectSafeLocalPath(path.join(dir, ".env"), "state").ok).toBe(false);
    expect(inspectSafeLocalPath("C:\\firm\\vault\\whats-new.json", "state").ok).toBe(false);
    expect(inspectSafeLocalPath("notes\0.json", "state").ok).toBe(false);
    expect(inspectSafeLocalPath(path.join(dir, "%2e%2e", "x.json"), "state").ok).toBe(false);
    expect(inspectSafeLocalPath("", "state").ok).toBe(false);

    const real = path.join(dir, "real.json");
    const link = path.join(dir, "link.json");
    fs.writeFileSync(real, "{}\n");
    if (trySymlink(real, link)) {
      expect(inspectSafeLocalPath(link, "state").ok).toBe(false);
    }
    expect(inspectSafeLocalPath(real, "state").ok).toBe(true);
  });

  it("allows ancestor OS symlinks and refuses escapes into vault directories", () => {
    const dir = tempDir("srs-anc-");
    const realRoot = path.join(dir, "real-root");
    fs.mkdirSync(realRoot);
    const ancestor = path.join(dir, "os-link");
    if (!trySymlink(realRoot, ancestor)) return;
    expect(inspectSafeLocalPath(path.join(ancestor, "whats-new.json"), "state").ok).toBe(true);

    const vaultRoot = path.join(dir, "vault");
    fs.mkdirSync(vaultRoot);
    const escape = path.join(dir, "escape-link");
    if (!trySymlink(vaultRoot, escape)) return;
    expect(inspectSafeLocalPath(path.join(escape, "state.json"), "state").ok).toBe(false);
  });

  it("refuses unsafe whats-new --state paths with exit 2", async () => {
    const dir = tempDir("srs-wn-");
    const captured = makeIo();
    const vaultState = path.join(dir, "vault", "whats-new.json");
    expect(await runCli(["whats-new", "--state", vaultState], captured.io)).toBe(2);
    expect(captured.err()).toMatch(/vault|sensitive/);
    expect(markVersionSeen(vaultState, "0.7.0")).toBe(false);
    expect(shouldShowWhatsNew(vaultState, "0.7.0")).toBe(true);
  });

  it("keeps What's New visible until dismiss", async () => {
    const dir = tempDir("srs-dismiss-");
    const statePath = path.join(dir, "whats-new.json");
    const first = makeIo();
    expect(await runCli(["whats-new", "--state", statePath], first.io)).toBe(0);
    expect(first.out()).toContain("What's New");
    expect(loadWhatsNewState(statePath).dismissedVersion).toBeNull();

    const dismissed = makeIo();
    expect(await runCli(["whats-new", "--dismiss", "--state", statePath], dismissed.io)).toBe(0);
    expect(dismissWhatsNew(statePath, "0.7.0")).toBe(true);

    const after = makeIo();
    expect(await runCli(["whats-new", "--state", statePath], after.io)).toBe(0);
    expect(after.out()).toContain("No unseen release notes.");
  });

  it("computes an offline changelog delta through the library helper", () => {
    const markdown = "## [0.3.0] - 2026-02-01\n### Features\n- Batch\n\n## [0.2.0] - 2026-01-01\n### Bug fixes\n- Crash\n";
    const delta = checkUpdateFromChangelog(markdown, "0.1.0");
    expect(delta.toVersion).toBe("0.3.0");
    expect(delta.features).toEqual(["Batch"]);
    expect(delta.bugFixes).toEqual(["Crash"]);
  });

  it("covers whats-new help, json dismiss, changelog paths, and empty notes", async () => {
    const dir = tempDir("srs-wn-cov-");
    const statePath = path.join(dir, "whats-new.json");
    const changelogPath = path.join(dir, "CHANGELOG.md");
    fs.writeFileSync(changelogPath, "## [0.7.0] - 2026-12-24\n### Features\n- Disk notes\n");

    const help = makeIo();
    expect(await runCli(["whats-new", "--help"], help.io)).toBe(0);
    expect(help.out()).toContain("Usage: sovereign-repo-standard whats-new");

    const fromDisk = makeIo();
    const { changelogMarkdown: _ignoredDisk, ...diskBase } = fromDisk.io;
    void _ignoredDisk;
    const diskIo = { ...diskBase, cwd: dir, scriptPath: path.join(dir, "bin.js") };
    expect(await runCli(["whats-new", "--changelog", changelogPath, "--state", statePath], diskIo)).toBe(0);
    expect(fromDisk.out()).toContain("Disk notes");

    const unsafe = makeIo();
    expect(await runCli(["whats-new", "--changelog", path.join(dir, "vault", "CHANGELOG.md"), "--state", statePath], unsafe.io)).toBe(2);
    expect(unsafe.err()).toMatch(/vault|sensitive|Unable to read/);

    const empty = makeIo();
    const emptyIo = { ...empty.io, changelogMarkdown: "## [0.7.0] - 2026-12-24\n" };
    expect(await runCli(["whats-new", "--state", statePath], emptyIo)).toBe(0);
    expect(empty.out()).toContain("No documented changes in this range.");

    const dismissed = makeIo();
    expect(await runCli(["whats-new", "--dismiss", "--json", "--state", statePath], dismissed.io)).toBe(0);
    expect(JSON.parse(dismissed.out()).dismissed).toBe(true);

    const envState = path.join(dir, "env-state.json");
    const viaEnv = makeIo();
    const envIo = { ...viaEnv.io, env: { SOVEREIGN_WHATS_NEW_STATE: envState } };
    expect(await runCli(["whats-new"], envIo)).toBe(0);
    expect(viaEnv.out()).toContain("What's New");

    const blocked = path.join(dir, "not-a-dir");
    fs.writeFileSync(blocked, "x\n");
    const blockedParent = makeIo();
    expect(await runCli(["whats-new", "--dismiss", "--state", path.join(blocked, "whats-new.json")], blockedParent.io)).toBe(2);
    expect(blockedParent.err()).toMatch(/not a directory|Unable to write/);

    const dirState = path.join(dir, "state-as-dir");
    fs.mkdirSync(dirState);
    const failWrite = makeIo();
    expect(await runCli(["whats-new", "--dismiss", "--state", dirState], failWrite.io)).toBe(2);
    expect(failWrite.err()).toContain("Unable to write What's New state file");
  });

  it("covers offline check-update help, version errors, and explicit changelog paths", async () => {
    const dir = tempDir("srs-cu-cov-");
    const changelogPath = path.join(dir, "CHANGELOG.md");
    fs.writeFileSync(changelogPath, "## [0.7.0] - 2026-12-24\n### Features\n- Explicit notes\n");

    const help = makeIo();
    expect(await runCli(["check-update", "--help"], help.io)).toBe(0);
    expect(help.out()).toContain("Usage: sovereign-repo-standard check-update");

    const badFrom = makeIo();
    expect(await runCli(["check-update", "--from", "nope"], badFrom.io)).toBe(2);
    expect(badFrom.err()).toContain("--from must be a semantic version");

    const badTo = makeIo();
    expect(await runCli(["check-update", "--to", "nope"], badTo.io)).toBe(2);
    expect(badTo.err()).toContain("--to must be a semantic version");

    const explicit = makeIo();
    const { changelogMarkdown: _ignoredExplicit, ...explicitBase } = explicit.io;
    void _ignoredExplicit;
    expect(await runCli(["check-update", "--from", "0.6.0", "--changelog", changelogPath], explicitBase)).toBe(0);
    expect(explicit.out()).toContain("Explicit notes");

    const missing = makeIo();
    expect(await runCli(["check-update", "--changelog", path.join(dir, "missing.md")], missing.io)).toBe(2);
    expect(missing.err()).toContain("Unable to read local CHANGELOG.md");

    const current = makeIo();
    expect(await runCli(["check-update", "--from", "0.7.0", "--to", "0.7.0"], current.io)).toBe(0);
    expect(current.out()).toContain("is up to date with the local changelog.");
  });
});

describe("built CLI binary usage hardening", () => {
  it("rebuilds dist and exits 2 for unknown flags on the packaged binary", () => {
    execFileSync(process.execPath, [TSC, "-p", "tsconfig.build.json"], { cwd: ROOT, stdio: "pipe" });
    expect(fs.existsSync(BIN)).toBe(true);

    const help = runBin(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("whats-new");

    const unknown = runBin(["audit", ".", "--bogus"]);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain("Unknown option for audit");
    expect(unknown.stdout).toBe("");

    const notes = runBin(["check-update", "--from", "0.6.0", "--to", "0.7.0", "--json"]);
    expect(notes.status).toBe(0);
    expect(JSON.parse(notes.stdout).offline).toBe(true);
  });
});

function runBin(args: readonly string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [BIN, ...args], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, CI: "true" },
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err: unknown) {
    const failed = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: failed.status ?? 1,
      stdout: String(failed.stdout ?? ""),
      stderr: String(failed.stderr ?? ""),
    };
  }
}
