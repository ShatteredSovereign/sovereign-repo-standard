import * as os from "node:os";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/cli.js";
import { buildFeedbackDraft, compareSemver } from "../src/index.js";

function makeIo(overrides: Partial<CliIo> = {}): {
  io: CliIo;
  getOut: () => string;
  getErr: () => string;
} {
  let out = "";
  let err = "";
  const io: CliIo = {
    stdout: (chunk) => {
      out += chunk;
    },
    stderr: (chunk) => {
      err += chunk;
    },
    isInteractive: false,
    isCi: true,
    version: "0.1.0",
    ...overrides,
  };
  return { io, getOut: () => out, getErr: () => err };
}

describe("CLI commands and output contracts", () => {
  it("shows Star + Feedback links ONLY in interactive non-CI --help", async () => {
    const interactive = makeIo({ isInteractive: true, isCi: false });
    expect(await runCli(["--help"], interactive.io)).toBe(0);
    expect(interactive.getOut()).toContain("Star on GitHub:");
    expect(interactive.getOut()).toContain("Send feedback:");

    const ciMode = makeIo({ isInteractive: true, isCi: true });
    expect(await runCli(["--help"], ciMode.io)).toBe(0);
    expect(ciMode.getOut()).not.toContain("Star on GitHub:");

    const piped = makeIo({ isInteractive: false, isCi: false });
    expect(await runCli(["--help"], piped.io)).toBe(0);
    expect(piped.getOut()).not.toContain("Star on GitHub:");
  });

  it("outputs clean JSON on audit --json with zero stderr noise", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const { io, getOut, getErr } = makeIo();
    const code = await runCli(["audit", repoRoot, "--json"], io);
    expect(code).toBe(0);
    expect(getErr()).toBe("");
    const parsed = JSON.parse(getOut()) as { passed: boolean; summary: { score: number } };
    expect(parsed.passed).toBe(true);
    expect(parsed.summary.score).toBe(100);
  }, 20_000);

  it("supports checklist --json and --version", async () => {
    const ver = makeIo();
    expect(await runCli(["--version"], ver.io)).toBe(0);
    expect(ver.getOut().trim()).toBe("0.1.0");

    const cl = makeIo();
    expect(await runCli(["checklist", "--json"], cl.io)).toBe(0);
    const parsed = JSON.parse(cl.getOut()) as { items: unknown[] };
    expect(parsed.items.length).toBeGreaterThanOrEqual(6);
  });

  it("handles manual check-update cleanly (up-to-date, newer available, and network error)", async () => {
    expect(compareSemver("0.2.0", "0.1.0")).toBe(1);
    expect(compareSemver("0.1.0", "0.1.0")).toBe(0);
    expect(compareSemver("0.1.0", "1.0.0")).toBe(-1);

    const newer = makeIo({
      fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ version: "0.2.0" }) }),
    });
    expect(await runCli(["check-update", "--json"], newer.io)).toBe(0);
    const newerJson = JSON.parse(newer.getOut()) as { updateAvailable: boolean; latestVersion: string };
    expect(newerJson.updateAvailable).toBe(true);
    expect(newerJson.latestVersion).toBe("0.2.0");

    const failed = makeIo({
      fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    });
    expect(await runCli(["check-update", "--json"], failed.io)).toBe(1);
    const failJson = JSON.parse(failed.getOut()) as { error?: string };
    expect(failJson.error).toContain("503");
  });

  it("keeps feedback URL field IDs strictly synchronized with .github/ISSUE_TEMPLATE/*.yml", () => {
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const bugYaml = fs.readFileSync(path.join(repoRoot, ".github", "ISSUE_TEMPLATE", "bug_report.yml"), "utf8");
    const featYaml = fs.readFileSync(path.join(repoRoot, ".github", "ISSUE_TEMPLATE", "feature_request.yml"), "utf8");

    const extractIds = (yaml: string): Set<string> => {
      const ids = new Set<string>();
      for (const m of yaml.matchAll(/^\s*id:\s*([A-Za-z0-9_-]+)/gm)) {
        if (m[1]) ids.add(m[1]);
      }
      return ids;
    };

    const bugIds = extractIds(bugYaml);
    const featIds = extractIds(featYaml);

    const bugDraft = buildFeedbackDraft({
      type: "bug",
      title: "Test bug",
      summary: "Something broke",
      expected: "Expected pass",
      reproduce: "Run audit",
      logs: "Error log",
      version: "0.1.0",
    });
    const bugParams = new URL(bugDraft.url).searchParams;
    expect(bugParams.get("template")).toBe("bug_report.yml");
    for (const key of ["what-happened", "expected", "reproduce", "version", "node", "os", "logs"]) {
      expect(bugIds.has(key)).toBe(true);
      expect(bugParams.has(key)).toBe(true);
    }

    const featDraft = buildFeedbackDraft({
      type: "feature",
      title: "Test feature",
      summary: "Need new check",
      expected: "Add check",
      version: "0.1.0",
    });
    const featParams = new URL(featDraft.url).searchParams;
    expect(featParams.get("template")).toBe("feature_request.yml");
    for (const key of ["problem", "proposal", "version"]) {
      expect(featIds.has(key)).toBe(true);
      expect(featParams.has(key)).toBe(true);
    }
  });
  it("runs init (dry-run, text, json, error), audit --fix, and feedback text/interactive/error paths", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "srs-cli-full-"));
    try {
      // init text + dry-run
      const initDry = makeIo();
      expect(await runCli(["init", tmp, "--owner", "Acme", "--name", "demo", "--dry-run"], initDry.io)).toBe(0);
      expect(initDry.getOut()).toContain("Scaffold plan (dry-run):");

      // init json (real write)
      const initReal = makeIo();
      expect(await runCli(["init", tmp, "--owner", "Acme", "--name", "demo", "--json"], initReal.io)).toBe(0);
      expect(JSON.parse(initReal.getOut()).dryRun).toBe(false);

      // init missing value error & nonexistent target
      const initErr = makeIo();
      expect(await runCli(["init", "--owner"], initErr.io)).toBe(2);
      const initNoDir = makeIo();
      expect(await runCli(["init", path.join(tmp, "nope")], initNoDir.io)).toBe(2);

      // audit --help, --format markdown, invalid --format, --fix
      const auditHelp = makeIo();
      expect(await runCli(["audit", "--help"], auditHelp.io)).toBe(0);

      const badFmt = makeIo();
      expect(await runCli(["audit", tmp, "--format", "xml"], badFmt.io)).toBe(2);

      const mdAudit = makeIo();
      const mdCode = await runCli(["audit", tmp, "--format", "markdown", "--fix"], mdAudit.io);
      expect(mdCode).toBe(1); // missing package.json & README
      expect(mdAudit.getOut()).toContain("# Repository Standard Audit:");

      // checklist text mode
      const clText = makeIo();
      expect(await runCli(["checklist"], clText.io)).toBe(0);
      expect(clText.getOut()).toContain("Sovereign Public-Repo Standard Checklist:");

      // feedback interactive text mode, json mode, and invalid --type
      const fbInteractive = makeIo({ isInteractive: true, isCi: false });
      expect(await runCli(["feedback", "--type", "feature", "--title", "Add check", "--summary", "Details"], fbInteractive.io)).toBe(0);
      expect(fbInteractive.getOut()).toContain("Star on GitHub:");

      const fbJson = makeIo();
      expect(await runCli(["feedback", "--type", "bug", "--title", "Crash", "--summary", "Oops", "--json"], fbJson.io)).toBe(0);
      expect(JSON.parse(fbJson.getOut()).template).toBe("bug_report.yml");

      const fbBad = makeIo();
      expect(await runCli(["feedback", "--type", "invalid"], fbBad.io)).toBe(2);

      // check-update text mode (up to date, update available, network throw)
      const upToDate = makeIo({
        fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ version: "0.1.0" }) }),
      });
      expect(await runCli(["check-update"], upToDate.io)).toBe(0);
      expect(upToDate.getOut()).toContain("is up to date");

      const hasUpdate = makeIo({
        fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ version: "0.3.0" }) }),
      });
      expect(await runCli(["check-update"], hasUpdate.io)).toBe(0);
      expect(hasUpdate.getOut()).toContain("Update available:");

      const netErr = makeIo({
        fetchFn: async () => {
          throw new Error("ECONNREFUSED");
        },
      });
      expect(await runCli(["check-update"], netErr.io)).toBe(1);
      expect(netErr.getErr()).toContain("ECONNREFUSED");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

});
