/**
 * CLI handler for `whats-new`: local first-launch notes and full release notes.
 * Reads CHANGELOG.md from disk and a local state file. Zero network calls.
 *
 * @packageDocumentation
 */

import * as os from "node:os";
import { computeChangelogDelta, changelogDeltaHasNotes } from "./changelogDelta.js";
import { formatChangelogDelta } from "./changelogFormat.js";
import { loadLocalChangelog } from "./changelogLoad.js";
import { parseCliArgs } from "./cliFlags.js";
import {
  markVersionSeen,
  resolveWhatsNewStatePath,
  shouldShowWhatsNew,
  whatsNewFromVersion,
  whatsNewStatePathError,
} from "./whatsNewState.js";

/** Process I/O subset needed by the whats-new command. */
export interface WhatsNewIo {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
  readonly scriptPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homedir?: string;
  readonly changelogMarkdown?: string;
  readonly statePath?: string;
}

const WHATS_NEW_VALUES = new Set(["--state", "--changelog"]);
const WHATS_NEW_FLAGS = new Set([
  "--json",
  "--all",
  "--peek",
  "--dismiss",
  "--state",
  "--changelog",
  "--help",
  "-h",
]);

/**
 * Handle `whats-new [--all] [--peek] [--dismiss] [--state <path>] [--changelog <path>] [--json]`.
 * Shows unseen notes until dismissed, or the full local changelog with `--all`.
 */
export function handleWhatsNewCommand(
  args: readonly string[],
  io: WhatsNewIo,
  version: string,
): number {
  const parsed = parseCliArgs(args, {
    command: "whats-new",
    allowedFlags: WHATS_NEW_FLAGS,
    valueFlags: WHATS_NEW_VALUES,
    maxPositionals: 0,
  });
  if (parsed.error !== undefined) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.help) {
    io.stdout(
      "Usage: sovereign-repo-standard whats-new [--all] [--peek] [--dismiss] [--state <path>] [--changelog <path>] [--json]\n",
    );
    return 0;
  }
  return emitWhatsNew(parsed, io, version);
}

function emitWhatsNew(
  parsed: { readonly flags: Set<string>; readonly values: Map<string, string> },
  io: WhatsNewIo,
  version: string,
): number {
  const statePath = resolveStatePath(parsed.values.get("--state"), io);
  const pathError = whatsNewStatePathError(statePath);
  if (pathError !== null) {
    io.stderr(pathError + "\n");
    return 2;
  }
  if (parsed.flags.has("--dismiss")) return emitDismiss(parsed.flags.has("--json"), statePath, version, io);
  return emitNotes(parsed, io, version, statePath);
}

function emitDismiss(json: boolean, statePath: string, version: string, io: WhatsNewIo): number {
  if (!markVersionSeen(statePath, version)) {
    io.stderr("Unable to write What's New state file\n");
    return 2;
  }
  if (json) {
    io.stdout(JSON.stringify({ dismissed: true, version }, null, 2) + "\n");
    return 0;
  }
  io.stdout(`What's New dismissed for v${version}.\n`);
  return 0;
}

function emitNotes(
  parsed: { readonly flags: Set<string>; readonly values: Map<string, string> },
  io: WhatsNewIo,
  version: string,
  statePath: string,
): number {
  const markdown = loadNotesMarkdown(parsed.values.get("--changelog"), io);
  if (markdown.error !== undefined) {
    io.stderr(markdown.error + "\n");
    return 2;
  }
  const all = parsed.flags.has("--all");
  const from = all ? "0.0.0" : whatsNewFromVersion(statePath);
  const delta = computeChangelogDelta(markdown.text, from, version);
  const show = all || shouldShowWhatsNew(statePath, version);
  writeWhatsNewOutput(parsed.flags.has("--json"), io, { delta, show, version, all });
  return 0;
}

function loadNotesMarkdown(
  changelogPath: string | undefined,
  io: WhatsNewIo,
): { readonly text: string; readonly error?: string } {
  if (changelogPath !== undefined) {
    const loaded = loadLocalChangelog({ explicitPath: changelogPath });
    if (loaded.error !== undefined) return { text: "", error: loaded.error };
    return { text: loaded.markdown ?? "" };
  }
  if (io.changelogMarkdown !== undefined) return { text: io.changelogMarkdown };
  const loaded = loadLocalChangelog({
    ...(io.scriptPath !== undefined ? { scriptPath: io.scriptPath } : {}),
    cwd: io.cwd ?? process.cwd(),
  });
  return { text: loaded.markdown ?? "" };
}

function resolveStatePath(explicit: string | undefined, io: WhatsNewIo): string {
  if (explicit !== undefined && explicit.trim() !== "") return explicit;
  if (io.statePath !== undefined && io.statePath.trim() !== "") return io.statePath;
  return resolveWhatsNewStatePath(io.env ?? {}, io.homedir ?? os.homedir());
}

function writeWhatsNewOutput(
  json: boolean,
  io: WhatsNewIo,
  view: {
    readonly delta: ReturnType<typeof computeChangelogDelta>;
    readonly show: boolean;
    readonly version: string;
    readonly all: boolean;
  },
): void {
  if (json) {
    io.stdout(JSON.stringify({ show: view.show, version: view.version, delta: view.delta }, null, 2) + "\n");
    return;
  }
  if (!view.show) {
    io.stdout("No unseen release notes.\n");
    return;
  }
  if (!changelogDeltaHasNotes(view.delta) && !view.all) {
    io.stdout(`What's New (v${view.version})\n\nNo documented changes in this range.\n`);
    return;
  }
  io.stdout(formatChangelogDelta(view.delta, { format: "text" }));
}
