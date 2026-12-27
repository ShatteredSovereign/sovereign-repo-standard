import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import {
  computeChangelogDelta,
  formatChangelogDelta,
  markVersionSeen,
  parseChangelogMarkdown,
  parseGitHubReleases,
  readLastSeenVersion,
  resolveWhatsNewStatePath,
  shouldShowWhatsNew,
} from "../src/index.js";

const SAMPLE = `# Changelog

## [Unreleased]

### Added
- Future work

## [0.3.2] - 2026-03-02

### Added
- Export helper

### Fixed
- Crash on empty input

## [0.3.0] - 2026-02-01

### New Features
- Batch mode

### Tax-Law Updates
- 2026 standard deduction tables

## [0.2.0] - 2026-01-15

### Statutory Updates
- Updated filing deadline note

### Bug Fixes
- Off-by-one in parser

## [0.1.0] - 2026-01-01

### Changed
- Initial public API
`;

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-whats-new-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("changelog parser and semver delta", () => {
  it("parses Keep a Changelog sections into the four standard groups", () => {
    const releases = parseChangelogMarkdown(SAMPLE);
    expect(releases.map((r) => r.version)).toEqual(["unreleased", "0.3.2", "0.3.0", "0.2.0", "0.1.0"]);
    expect(releases.find((r) => r.version === "0.3.0")?.features).toEqual(["Batch mode"]);
    expect(releases.find((r) => r.version === "0.3.0")?.taxLawUpdates).toEqual(["2026 standard deduction tables"]);
    expect(releases.find((r) => r.version === "0.2.0")?.taxLawUpdates).toEqual(["Updated filing deadline note"]);
    expect(releases.find((r) => r.version === "0.2.0")?.bugFixes).toEqual(["Off-by-one in parser"]);
  });

  it("aggregates every skipped release strictly after fromVersion through toVersion", () => {
    const delta = computeChangelogDelta(SAMPLE, "0.1.0", "0.3.2");
    expect(delta.releases.map((r) => r.version)).toEqual(["0.3.2", "0.3.0", "0.2.0"]);
    expect(delta.features).toEqual(["Export helper", "Batch mode"]);
    expect(delta.bugFixes).toEqual(["Crash on empty input", "Off-by-one in parser"]);
    expect(delta.taxLawUpdates).toEqual(["2026 standard deduction tables", "Updated filing deadline note"]);
    expect(delta.changed).toEqual([]);
  });

  it("treats v prefixes as equivalent and sorts with semver, not string order", () => {
    const markdown = `## [0.10.0] - 2026-04-01\n### Added\n- Ten\n\n## [0.9.0] - 2026-03-01\n### Added\n- Nine\n\n## [0.2.0] - 2026-01-01\n### Added\n- Two\n`;
    const delta = computeChangelogDelta(markdown, "v0.2.0", "v0.10.0");
    expect(delta.releases.map((r) => r.version)).toEqual(["0.10.0", "0.9.0"]);
    expect(delta.features).toEqual(["Ten", "Nine"]);
  });

  it("classifies unsectioned bullets by their leading verbs", () => {
    const markdown = "## [0.2.0] - 2026-01-01\n- Added search\n- Fixed crash\n- Tax-Law table refresh\n- Tightened defaults\n";
    const delta = computeChangelogDelta(markdown, "0.1.0", "0.2.0");
    expect(delta.features).toEqual(["Added search"]);
    expect(delta.bugFixes).toEqual(["Fixed crash"]);
    expect(delta.taxLawUpdates).toEqual(["Tax-Law table refresh"]);
    expect(delta.changed).toEqual(["Tightened defaults"]);
  });

  it("excludes fromVersion itself and versions above toVersion", () => {
    const delta = computeChangelogDelta(SAMPLE, "0.2.0", "0.3.0");
    expect(delta.releases.map((r) => r.version)).toEqual(["0.3.0"]);
    expect(delta.features).toEqual(["Batch mode"]);
  });

  it.each(["", "   ", "not a changelog", "## nope\n- item", null, 12, { bad: true }])(
    "returns an empty fail-safe parse for malformed changelog %j",
    (input) => {
      expect(parseChangelogMarkdown(input)).toEqual([]);
      expect(computeChangelogDelta(input, "0.1.0", "0.2.0").releases).toEqual([]);
    },
  );

  it("returns an empty delta for malformed versions without throwing", () => {
    expect(computeChangelogDelta(SAMPLE, "nope", "0.3.2").features).toEqual([]);
    expect(computeChangelogDelta(SAMPLE, "0.1.0", "").releases).toEqual([]);
    expect(() => computeChangelogDelta(undefined, undefined, undefined)).not.toThrow();
  });
});

describe("GitHub Release body parsing", () => {
  it("parses release bodies that already contain changelog headers", () => {
    const releases = parseGitHubReleases([
      {
        tag_name: "v0.3.2",
        body: "## [0.3.2] - 2026-03-02\n\n### Fixed\n- Crash on empty input\n",
        published_at: "2026-03-02T12:00:00Z",
      },
    ]);
    expect(releases).toHaveLength(1);
    expect(releases[0]?.version).toBe("0.3.2");
    expect(releases[0]?.bugFixes).toEqual(["Crash on empty input"]);
  });

  it("synthesizes a release from tag_name when the body has no version header", () => {
    const delta = computeChangelogDelta(
      [
        { tag_name: "v0.2.0", body: "### Added\n- From GitHub\n", published_at: "2026-01-15T00:00:00Z" },
        { tag_name: "v0.3.0", body: "### Tax-Law Updates\n- Bracket update\n", published_at: "2026-02-01T00:00:00Z" },
        { tag_name: "not-a-version", body: "### Added\n- Ignored\n" },
        { nope: true },
        null,
      ],
      "0.1.0",
      "0.3.0",
    );
    expect(delta.releases.map((r) => r.version)).toEqual(["0.3.0", "0.2.0"]);
    expect(delta.features).toEqual(["From GitHub"]);
    expect(delta.taxLawUpdates).toEqual(["Bracket update"]);
    expect(delta.releases[0]?.date).toBe("2026-02-01");
  });

  it("skips invalid GitHub payloads without throwing", () => {
    expect(parseGitHubReleases(null)).toEqual([]);
    expect(parseGitHubReleases({ tag_name: "v1.0.0" })).toEqual([]);
    expect(computeChangelogDelta("{}", "0.1.0", "1.0.0").releases).toEqual([]);
  });
});

describe("formatChangelogDelta", () => {
  const delta = computeChangelogDelta(SAMPLE, "0.1.0", "0.3.2");

  it("renders a grouped text What's New report", () => {
    const text = formatChangelogDelta(delta, { format: "text" });
    expect(text).toContain("What's New (v0.1.0 -> v0.3.2)");
    expect(text).toContain("Features");
    expect(text).toContain("Bug fixes");
    expect(text).toContain("Tax-law updates / Standards");
    expect(text).toContain("- Export helper");
  });

  it("renders markdown and json formats", () => {
    expect(formatChangelogDelta(delta, { format: "markdown" })).toContain("## What's New (v0.1.0 -> v0.3.2)");
    const parsed = JSON.parse(formatChangelogDelta(delta, { format: "json" })) as { features: string[] };
    expect(parsed.features).toContain("Batch mode");
  });

  it("never throws on malformed delta input", () => {
    expect(formatChangelogDelta(null)).toContain("What's New");
    expect(formatChangelogDelta({ fromVersion: 1 })).toContain("No documented changes");
  });
});

describe("first-launch What's New state", () => {
  it("shows notes on first launch, then hides them after markVersionSeen", () => {
    const statePath = path.join(makeTmpDir(), "whats-new.json");
    expect(readLastSeenVersion(statePath)).toBeNull();
    expect(shouldShowWhatsNew(statePath, "0.3.2")).toBe(true);
    expect(markVersionSeen(statePath, "v0.3.2")).toBe(true);
    expect(readLastSeenVersion(statePath)).toBe("0.3.2");
    expect(shouldShowWhatsNew(statePath, "0.3.2")).toBe(false);
  });

  it("shows notes again after a later upgrade", () => {
    const statePath = path.join(makeTmpDir(), "whats-new.json");
    expect(markVersionSeen(statePath, "0.3.0")).toBe(true);
    expect(shouldShowWhatsNew(statePath, "0.3.2")).toBe(true);
    expect(shouldShowWhatsNew(statePath, "0.2.0")).toBe(false);
  });

  it("treats malformed state as unseen and refuses vault paths", () => {
    const dir = makeTmpDir();
    const bad = path.join(dir, "whats-new.json");
    fs.writeFileSync(bad, "{not json");
    expect(readLastSeenVersion(bad)).toBeNull();
    expect(shouldShowWhatsNew(bad, "0.3.2")).toBe(true);

    const vaultPath = path.join(dir, "vault", "whats-new.json");
    expect(markVersionSeen(vaultPath, "0.3.2")).toBe(false);
    expect(fs.existsSync(vaultPath)).toBe(false);
    expect(readLastSeenVersion(vaultPath)).toBeNull();
    expect(shouldShowWhatsNew(vaultPath, "0.3.2")).toBe(true);
  });

  it("resolves the default state path from injected environment values", () => {
    expect(resolveWhatsNewStatePath({ SOVEREIGN_WHATS_NEW_STATE: "/tmp/custom-whats-new.json" }, "/home/u")).toBe(
      "/tmp/custom-whats-new.json",
    );
    expect(resolveWhatsNewStatePath({ XDG_CONFIG_HOME: "/xdg" }, "/home/u")).toBe(
      path.join("/xdg", "sovereign-repo-standard", "whats-new.json"),
    );
    expect(resolveWhatsNewStatePath({}, "/home/u")).toBe(
      path.join("/home/u", ".config", "sovereign-repo-standard", "whats-new.json"),
    );
  });
});

describe("CLI check-update and whats-new", () => {
  it("prints the local changelog delta during a manual check-update", async () => {
    let out = "";
    const io = {
      stdout: (chunk: string) => {
        out += chunk;
      },
      stderr: () => undefined,
      isInteractive: false,
      isCi: true,
      version: "0.1.0",
      changelogMarkdown: SAMPLE,
      fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ version: "0.3.2" }) }),
    };
    expect(await runCli(["check-update"], io)).toBe(0);
    expect(out).toContain("Local changelog notes: 0.1.0 -> 0.3.2");
    expect(out).toContain("What's New (v0.1.0 -> v0.3.2)");
    expect(out).toContain("Features");
  });

  it("includes changelogDelta in check-update --json without extra network calls", async () => {
    let out = "";
    const io = {
      stdout: (chunk: string) => {
        out += chunk;
      },
      stderr: () => undefined,
      isInteractive: false,
      isCi: true,
      version: "0.1.0",
      changelogReleases: [{ tag_name: "v0.3.2", body: "### Added\n- GitHub note\n", published_at: "2026-03-02" }],
      fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ version: "0.3.2" }) }),
    };
    expect(await runCli(["check-update", "--json"], io)).toBe(0);
    const parsed = JSON.parse(out) as { changelogDelta: { features: string[] } };
    expect(parsed.changelogDelta.features).toEqual(["GitHub note"]);
  });

  it("shows first-launch notes, marks them seen, and reopens the full changelog", async () => {
    const dir = makeTmpDir();
    const statePath = path.join(dir, "whats-new.json");
    let out = "";
    const io = {
      stdout: (chunk: string) => {
        out += chunk;
      },
      stderr: () => undefined,
      isInteractive: false,
      isCi: true,
      version: "0.3.2",
      changelogMarkdown: SAMPLE,
      statePath,
    };
    expect(await runCli(["whats-new"], io)).toBe(0);
    expect(out).toContain("What's New (v0.0.0 -> v0.3.2)");
    expect(readLastSeenVersion(statePath)).toBeNull();

    out = "";
    expect(await runCli(["whats-new", "--dismiss"], io)).toBe(0);
    expect(readLastSeenVersion(statePath)).toBe("0.3.2");

    out = "";
    expect(await runCli(["whats-new"], io)).toBe(0);
    expect(out).toContain("No unseen release notes.");

    out = "";
    expect(await runCli(["whats-new", "--all"], io)).toBe(0);
    expect(out).toContain("Export helper");
  });

  it("supports whats-new --json, --peek, and unknown flags", async () => {
    const dir = makeTmpDir();
    const statePath = path.join(dir, "whats-new.json");
    let out = "";
    let err = "";
    const io = {
      stdout: (chunk: string) => {
        out += chunk;
      },
      stderr: (chunk: string) => {
        err += chunk;
      },
      isInteractive: false,
      isCi: true,
      version: "0.3.2",
      changelogMarkdown: SAMPLE,
      statePath,
    };
    expect(await runCli(["whats-new", "--json", "--peek"], io)).toBe(0);
    const parsed = JSON.parse(out) as { show: boolean; delta: { features: string[] } };
    expect(parsed.show).toBe(true);
    expect(parsed.delta.features).toContain("Export helper");
    expect(readLastSeenVersion(statePath)).toBeNull();

    out = "";
    expect(await runCli(["whats-new", "--force"], io)).toBe(2);
    expect(err).toContain("Unknown option for whats-new");
  });
});
