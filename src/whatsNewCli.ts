/**
 * CLI handler for `whats-new`: local first-launch notes and full release notes.
 * Reads CHANGELOG.md from disk and a local state file. Zero network calls.
 *
 * @packageDocumentation
 */

import * as os from "node:os";
import { computeChangelogDelta, changelogDeltaHasNotes } from "./changelogDelta.js";
import { formatChangelogDelta } from "./changelogFormat.js";
import { readLocalChangelogMarkdown } from "./changelogLoad.js";
import {
  markVersionSeen,
  readLastSeenVersion,
  resolveWhatsNewStatePath,
  shouldShowWhatsNew,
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

const ALLOWED_FLAGS = new Set(["--json", "--all", "--peek"]);

interface WhatsNewFlags {
  readonly json: boolean;
  readonly all: boolean;
  readonly peek: boolean;
  readonly error?: string;
}

/**
 * Handle `whats-new [--all] [--peek] [--json]`.
 * Shows unseen notes after an update, or the full local changelog with `--all`.
 */
export function handleWhatsNewCommand(
  args: readonly string[],
  io: WhatsNewIo,
  version: string,
): number {
  const flags = parseWhatsNewFlags(args);
  if (flags.error !== undefined) {
    io.stderr(flags.error + "\n");
    return 2;
  }
  return emitWhatsNew(flags, io, version);
}

function parseWhatsNewFlags(args: readonly string[]): WhatsNewFlags {
  const unknown = args.find((arg) => !ALLOWED_FLAGS.has(arg));
  const flags = new Set(args);
  const parsed = { json: flags.has("--json"), all: flags.has("--all"), peek: flags.has("--peek") };
  if (unknown !== undefined) return { ...parsed, error: `Unknown option for whats-new: ${unknown}` };
  return parsed;
}

function emitWhatsNew(flags: WhatsNewFlags, io: WhatsNewIo, version: string): number {
  const statePath = resolveStatePath(io);
  const delta = computeChangelogDelta(loadMarkdown(io), fromVersionFor(flags, statePath), version);
  const show = shouldEmitNotes(flags, statePath, version);
  writeWhatsNewOutput(flags, io, { delta, show, statePath, version });
  persistSeenVersion(flags, show, statePath, version);
  return 0;
}

function loadMarkdown(io: WhatsNewIo): string {
  return io.changelogMarkdown ?? readLocalChangelogMarkdown(io.scriptPath, io.cwd ?? process.cwd()) ?? "";
}

function fromVersionFor(flags: WhatsNewFlags, statePath: string): string {
  if (flags.all) return "0.0.0";
  return readLastSeenVersion(statePath) ?? "0.0.0";
}

function shouldEmitNotes(flags: WhatsNewFlags, statePath: string, version: string): boolean {
  return flags.all || shouldShowWhatsNew(statePath, version);
}

function persistSeenVersion(flags: WhatsNewFlags, show: boolean, statePath: string, version: string): void {
  if (!show || flags.peek) return;
  markVersionSeen(statePath, version);
}

function resolveStatePath(io: WhatsNewIo): string {
  if (io.statePath !== undefined && io.statePath.trim() !== "") return io.statePath;
  return resolveWhatsNewStatePath(io.env ?? {}, io.homedir ?? os.homedir());
}

function writeWhatsNewOutput(
  flags: WhatsNewFlags,
  io: WhatsNewIo,
  view: {
    readonly delta: ReturnType<typeof computeChangelogDelta>;
    readonly show: boolean;
    readonly statePath: string;
    readonly version: string;
  },
): void {
  if (flags.json) {
    io.stdout(JSON.stringify({ show: view.show, version: view.version, delta: view.delta }, null, 2) + "\n");
    return;
  }
  if (!view.show) {
    io.stdout("No unseen release notes.\n");
    return;
  }
  if (!changelogDeltaHasNotes(view.delta) && !flags.all) {
    io.stdout(`What's New (v${view.version})\n\nNo documented changes in this range.\n`);
    return;
  }
  io.stdout(formatChangelogDelta(view.delta, { format: "text" }));
}
