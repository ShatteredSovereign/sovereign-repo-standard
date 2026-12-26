/**
 * CLI handlers for `check-update`, `check-update --apply`, and `update`.
 *
 * @packageDocumentation
 */

import { checkForUpdate } from "./checkUpdate.js";
import type { FetchLike } from "./checkUpdate.js";
import { changelogDeltaHasNotes, computeChangelogDelta } from "./changelogDelta.js";
import type { ChangelogDelta } from "./changelogDelta.js";
import { formatChangelogDelta } from "./changelogFormat.js";
import { readLocalChangelogMarkdown } from "./changelogLoad.js";
import {
  applyUpdate,
  detectInstallMode,
  detectLocalPackageManager,
  isGlobalInstall,
} from "./selfUpdate.js";
import type { CommandRunner, InstallMode, UpdateOutcome } from "./selfUpdate.js";

export type { CommandRunner } from "./selfUpdate.js";
import type { CheckUpdateResult } from "./types.js";

/** Process I/O subset needed by the update commands. */
export interface UpdateIo {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
  readonly fetchFn?: FetchLike;
  readonly scriptPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly commandRunner?: CommandRunner;
  readonly cwd?: string;
  readonly changelogMarkdown?: string;
  readonly changelogReleases?: readonly unknown[];
}

const PACKAGE_NAME = "sovereign-repo-standard";
const ALLOWED_FLAGS = new Set(["--json", "--apply", "--dry-run", "--quiet"]);

interface UpdateFlags {
  readonly json: boolean;
  readonly apply: boolean;
  readonly dryRun: boolean;
  readonly error?: string;
}

function parseUpdateFlags(command: string, args: readonly string[]): UpdateFlags {
  const unknown = args.find((a) => !ALLOWED_FLAGS.has(a));
  const flags = new Set(args);
  const base = { json: flags.has("--json"), dryRun: flags.has("--dry-run") };
  if (unknown !== undefined) return { ...base, apply: false, error: `Unknown option for ${command}: ${unknown}` };
  if (command === "check-update" && base.dryRun && !flags.has("--apply")) {
    return { ...base, apply: false, error: "--dry-run requires --apply (or use the update command)" };
  }
  return { ...base, apply: command === "update" || flags.has("--apply") };
}

function detectMode(io: UpdateIo): { readonly mode: InstallMode; readonly scriptPath: string | undefined } {
  const scriptPath = io.scriptPath ?? process.argv[1];
  return { mode: detectInstallMode({ scriptPath, env: io.env ?? {} }), scriptPath };
}

function printPlainCheck(result: CheckUpdateResult, io: UpdateIo, delta: ChangelogDelta | null): number {
  if (result.error !== undefined) {
    io.stderr(`Update check failed: ${result.error}\n`);
    return 1;
  }
  if (result.updateAvailable && result.latestVersion !== null) {
    io.stdout(
      `Update available: ${result.currentVersion} -> ${result.latestVersion}\nRun: npm install -g ${result.packageName}@latest\n`,
    );
    writeDeltaIfPresent(io, delta);
    return 0;
  }
  io.stdout(`${result.packageName} ${result.currentVersion} is up to date.\n`);
  return 0;
}

function writeDeltaIfPresent(io: UpdateIo, delta: ChangelogDelta | null): void {
  if (delta === null || !changelogDeltaHasNotes(delta)) return;
  io.stdout("\n" + formatChangelogDelta(delta, { format: "text" }));
}

function resolveChangelogDelta(result: CheckUpdateResult, io: UpdateIo): ChangelogDelta | null {
  if (!result.updateAvailable || result.latestVersion === null) return null;
  const source = io.changelogReleases ?? io.changelogMarkdown ?? readLocalChangelogMarkdown(io.scriptPath, io.cwd ?? "");
  return computeChangelogDelta(source ?? "", result.currentVersion, result.latestVersion);
}

function resultWithDelta(result: CheckUpdateResult, delta: ChangelogDelta | null): CheckUpdateResult & {
  readonly changelogDelta?: ChangelogDelta;
} {
  return delta === null ? result : { ...result, changelogDelta: delta };
}

function describeOutcome(result: CheckUpdateResult, outcome: UpdateOutcome): string {
  const head = `Update available: ${result.currentVersion} -> ${result.latestVersion ?? ""} (install: ${outcome.installMode})`;
  if (outcome.applied) return `${head}\nUpdated with: ${outcome.upgradeCommand}\n`;
  if (outcome.dryRun) return `${head}\nDry run: would run: ${outcome.upgradeCommand}\n`;
  if (isGlobalInstall(outcome.installMode)) return `${head}\nRun: ${outcome.upgradeCommand}\n`;
  return `${head}\nThis install is not modified automatically. To upgrade, run:\n  ${outcome.upgradeCommand}\n`;
}

function finishApply(result: CheckUpdateResult, flags: UpdateFlags, io: UpdateIo, delta: ChangelogDelta | null): number {
  if (!flags.json) writeDeltaIfPresent(io, delta);
  const { mode, scriptPath } = detectMode(io);
  const outcome = applyUpdate({
    packageName: PACKAGE_NAME,
    installMode: mode,
    localManager: detectLocalPackageManager(scriptPath),
    dryRun: flags.dryRun,
    ...(io.commandRunner !== undefined ? { runner: io.commandRunner } : {}),
  });
  if (flags.json) {
    io.stdout(JSON.stringify({ ...resultWithDelta(result, delta), update: outcome }, null, 2) + "\n");
    return outcome.error === undefined ? 0 : 1;
  }
  if (outcome.error !== undefined) {
    io.stderr(`Update failed: ${outcome.error}\nRun manually: ${outcome.upgradeCommand}\n`);
    return 1;
  }
  io.stdout(describeOutcome(result, outcome));
  return 0;
}

function reportNoChange(result: CheckUpdateResult, flags: UpdateFlags, io: UpdateIo, delta: ChangelogDelta | null): number {
  if (flags.json) {
    io.stdout(JSON.stringify(resultWithDelta(result, delta), null, 2) + "\n");
    return result.error === undefined ? 0 : 1;
  }
  return printPlainCheck(result, io, delta);
}

/**
 * Handle `check-update [--apply] [--dry-run] [--json]` and `update [--dry-run] [--json]`.
 * Queries npm only because the user explicitly ran one of these commands.
 */
export async function handleUpdateCommand(
  command: "check-update" | "update",
  args: readonly string[],
  io: UpdateIo,
  version: string,
): Promise<number> {
  const flags = parseUpdateFlags(command, args);
  if (flags.error !== undefined) {
    io.stderr(flags.error + "\n");
    return 2;
  }
  const result = await checkForUpdate({
    packageName: PACKAGE_NAME,
    currentVersion: version,
    ...(io.fetchFn !== undefined ? { fetchFn: io.fetchFn } : {}),
  });
  const delta = resolveChangelogDelta(result, io);
  const canApply = flags.apply && result.error === undefined && result.updateAvailable;
  return canApply ? finishApply(result, flags, io, delta) : reportNoChange(result, flags, io, delta);
}
