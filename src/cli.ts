/**
 * CLI argument parsing and command dispatch for sovereign-repo-standard.
 *
 * Output contract:
 * - stdout receives ONLY the requested command output (pure JSON when --json is set).
 * - stderr receives errors and neutral diagnostic cross-hints on real mismatch paths.
 * - Star + Feedback links appear ONLY in interactive --help and interactive feedback
 *   (strictly silent when CI=true, piped/non-TTY, or --json).
 *
 * @packageDocumentation
 */

import { TOOL_VERSION } from "./audit.js";
import { hintForUnknownCommand } from "./crossHints.js";
import { dispatchCliCommand } from "./cliDispatch.js";
import { trailingMetaError } from "./cliFlags.js";
import { renderUsage, showInteractiveFooter, type CliIo } from "./cliIo.js";

export type { CliIo } from "./cliIo.js";
export { renderUsage, showInteractiveFooter } from "./cliIo.js";

/** Return true only when interactive human output is appropriate. */
const HELP_FLAGS = new Set(["--help", "-h"]);
const VERSION_FLAGS = new Set(["--version", "-v"]);

/** Run the CLI with the given argv (excluding node and script path). */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const version = io.version ?? TOOL_VERSION;
  const [command, ...rest] = argv;
  const meta = handleMetaCommand(command, rest, io, version);
  if (meta !== null) return meta;
  if (command === undefined) return reportUnknownCommand(command, io);
  const dispatched = await dispatchCliCommand(command, rest, io, version);
  if (dispatched !== null) return dispatched;
  return reportUnknownCommand(command, io);
}

function handleMetaCommand(
  command: string | undefined,
  rest: readonly string[],
  io: CliIo,
  version: string,
): number | null {
  if (command === undefined || HELP_FLAGS.has(command)) return emitHelp(rest, io, version);
  if (VERSION_FLAGS.has(command)) return emitVersion(rest, io, version);
  return null;
}

function emitHelp(rest: readonly string[], io: CliIo, version: string): number {
  const extra = trailingMetaError("--help", rest);
  if (extra !== null) {
    io.stderr(extra + "\n");
    return 2;
  }
  io.stdout(renderUsage(version, showInteractiveFooter(io)));
  return 0;
}

function emitVersion(rest: readonly string[], io: CliIo, version: string): number {
  const extra = trailingMetaError("--version", rest);
  if (extra !== null) {
    io.stderr(extra + "\n");
    return 2;
  }
  io.stdout(version + "\n");
  return 0;
}

function reportUnknownCommand(command: string | undefined, io: CliIo): number {
  io.stderr(`Unknown command: ${String(command)}\n`);
  const hint = hintForUnknownCommand(String(command));
  if (hint !== null) io.stderr(hint + "\n");
  io.stderr("Run `sovereign-repo-standard --help` for usage.\n");
  return 2;
}
