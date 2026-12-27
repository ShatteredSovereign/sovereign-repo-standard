/**
 * CLI command table for sovereign-repo-standard. Keeps `cli.ts` as a thin
 * argv router while each handler owns its fail-closed flag allowlist.
 *
 * @packageDocumentation
 */

import { handleAuditCommand, handleChecklistCommand, handleFeedbackCommand, handleInitCommand } from "./cliCoreCommands.js";
import { handlePrGateCommand, handleRatchetCommand, handleWhatsNewCli } from "./cliCommands.js";
import { handleCheckUpdateNotes } from "./checkUpdateNotes.js";
import type { CliIo } from "./cliIo.js";
import { handleUpdateCommand } from "./updateCommand.js";

type CommandHandler = (args: readonly string[], io: CliIo, version: string) => Promise<number> | number;

/** Dispatch a known CLI command. Returns `null` when `command` is unknown. */
export async function dispatchCliCommand(
  command: string,
  args: readonly string[],
  io: CliIo,
  version: string,
): Promise<number | null> {
  const handler = commandTable()[command];
  if (handler === undefined) return null;
  return handler(args, io, version);
}

function commandTable(): Record<string, CommandHandler> {
  return {
    audit: handleAuditCommand,
    "pr-gate": handlePrGateCommand,
    ratchet: handleRatchetCommand,
    init: (args, io) => handleInitCommand(args, io),
    checklist: (args, io) => handleChecklistCommand(args, io),
    "check-update": (args, io, version) => handleCheckUpdateNotes(args, io, version),
    update: (args, io, version) => handleUpdateCommand("update", args, io, version),
    "whats-new": (args, io, version) => handleWhatsNewCli(args, io, version),
    feedback: handleFeedbackCommand,
  };
}
