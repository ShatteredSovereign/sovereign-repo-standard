/**
 * Offline `check-update` CLI: aggregate local changelog notes from the current
 * version to a newer changelog version. Zero network calls.
 *
 * @packageDocumentation
 */

import { checkUpdateFromChangelog, changelogDeltaHasNotes } from "./changelogDelta.js";
import type { ChangelogDelta } from "./changelogDelta.js";
import { formatChangelogDelta } from "./changelogFormat.js";
import { loadLocalChangelog } from "./changelogLoad.js";
import { parseCliArgs } from "./cliFlags.js";
import { compareSemver } from "./checkUpdate.js";
import { normalizeVersion } from "./changelogParse.js";

/** Process I/O subset needed by offline check-update. */
export interface CheckUpdateNotesIo {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
  readonly scriptPath?: string;
  readonly cwd?: string;
  readonly changelogMarkdown?: string;
  readonly changelogReleases?: readonly unknown[];
}

const CHECK_UPDATE_VALUES = new Set(["--from", "--to", "--changelog"]);
const CHECK_UPDATE_FLAGS = new Set(["--from", "--to", "--changelog", "--json", "--help", "-h"]);

/**
 * Handle `check-update [--from <ver>] [--to <ver>] [--changelog <path>] [--json]`.
 * Reads local CHANGELOG.md or injected release notes only.
 */
export function handleCheckUpdateNotes(
  args: readonly string[],
  io: CheckUpdateNotesIo,
  version: string,
): number {
  const parsed = parseCliArgs(args, {
    command: "check-update",
    allowedFlags: CHECK_UPDATE_FLAGS,
    valueFlags: CHECK_UPDATE_VALUES,
    maxPositionals: 0,
  });
  if (parsed.error !== undefined) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.help) {
    io.stdout(
      "Usage: sovereign-repo-standard check-update [--from <ver>] [--to <ver>] [--changelog <path>] [--json]\n",
    );
    return 0;
  }
  return emitCheckUpdateNotes(parsed.values, parsed.flags.has("--json"), io, version);
}

function emitCheckUpdateNotes(
  values: ReadonlyMap<string, string>,
  json: boolean,
  io: CheckUpdateNotesIo,
  version: string,
): number {
  const versions = resolveVersions(values, version);
  if (versions.error !== undefined) {
    io.stderr(versions.error + "\n");
    return 2;
  }
  const source = loadNotesSource(values.get("--changelog"), io);
  if (source.error !== undefined) {
    io.stderr(source.error + "\n");
    return 2;
  }
  const delta =
    versions.to === ""
      ? checkUpdateFromChangelog(source.markdown, versions.from)
      : checkUpdateFromChangelog(source.markdown, versions.from, versions.to);
  writeNotesOutput(json, io, version, delta);
  return 0;
}

function resolveVersions(
  values: ReadonlyMap<string, string>,
  version: string,
): { readonly from: string; readonly to: string; readonly error?: string } {
  const fromRaw = values.get("--from") ?? version;
  const toRaw = values.get("--to");
  const from = normalizeCliVersion(fromRaw);
  if (from === null) return { from: version, to: version, error: "--from must be a semantic version such as 0.2.0" };
  if (toRaw === undefined) return { from, to: "" };
  const to = normalizeCliVersion(toRaw);
  if (to === null) return { from, to: version, error: "--to must be a semantic version such as 0.3.0" };
  return { from, to };
}

function normalizeCliVersion(raw: string): string | null {
  if (raw.trim().toLowerCase() === "unreleased") return "unreleased";
  return normalizeVersion(raw);
}

function loadNotesSource(
  changelogPath: string | undefined,
  io: CheckUpdateNotesIo,
): { readonly markdown: unknown; readonly error?: string } {
  if (changelogPath !== undefined) {
    const loaded = loadLocalChangelog({ explicitPath: changelogPath });
    if (loaded.error !== undefined) return { markdown: "", error: loaded.error };
    return { markdown: loaded.markdown ?? "" };
  }
  if (io.changelogReleases !== undefined) return { markdown: io.changelogReleases };
  if (io.changelogMarkdown !== undefined) return { markdown: io.changelogMarkdown };
  const loaded = loadLocalChangelog({
    ...(io.scriptPath !== undefined ? { scriptPath: io.scriptPath } : {}),
    cwd: io.cwd ?? process.cwd(),
  });
  return { markdown: loaded.markdown ?? "" };
}

function writeNotesOutput(json: boolean, io: CheckUpdateNotesIo, version: string, delta: ChangelogDelta): void {
  const updateAvailable = isNewerTarget(delta.fromVersion, delta.toVersion);
  if (json) {
    io.stdout(
      JSON.stringify(
        {
          currentVersion: version,
          fromVersion: delta.fromVersion,
          toVersion: delta.toVersion,
          updateAvailable,
          changelogDelta: delta,
          offline: true,
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }
  if (!updateAvailable) {
    io.stdout(`sovereign-repo-standard ${version} is up to date with the local changelog.\n`);
    return;
  }
  io.stdout(`Local changelog notes: ${delta.fromVersion} -> ${delta.toVersion}\n`);
  if (changelogDeltaHasNotes(delta)) io.stdout("\n" + formatChangelogDelta(delta, { format: "text" }));
}

function isNewerTarget(fromVersion: string, toVersion: string): boolean {
  const from = normalizeVersion(fromVersion);
  const to = normalizeVersion(toVersion);
  if (from === null || to === null) return false;
  return compareSemver(to, from) > 0;
}
