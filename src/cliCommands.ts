/**
 * Extended CLI subcommand handlers: pr-gate and ratchet init.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import { auditRepo } from "./audit.js";
import { hintForUnsupportedTargetPath } from "./crossHints.js";
import { formatReport, writeSarifFileAtomic } from "./format.js";
import { writeRatchetBaseline } from "./ratchet.js";
import { parseCliArgs } from "./cliFlags.js";

export { handleWhatsNewCommand as handleWhatsNewCli } from "./whatsNewCli.js";

/** Minimal I/O interface needed by extended CLI subcommands. */
export interface SubcommandIo {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
}

interface ParsedPrGateArgs {
  readonly flags: Set<string>;
  readonly targetDir: string;
  readonly baseRef?: string;
  readonly sarifPath?: string;
  readonly error?: string;
  readonly help?: boolean;
}

const PR_GATE_VALUE_FLAGS = new Set(["--base", "--sarif"]);
const PR_GATE_FLAGS = new Set([
  "--strict", "--json", "--sarif", "--base", "--offline", "--staged", "--no-guardrails", "--help", "-h",
]);

/** Handle `sovereign-repo-standard pr-gate [dir] [--strict] [--json] [--sarif <path>] [--base <ref>] [--offline]`. */
export async function handlePrGateCommand(
  args: readonly string[],
  io: SubcommandIo,
  version: string,
): Promise<number> {
  const parsed = parsePrGateArgs(args);
  if (parsed.error !== undefined) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.help === true) {
    io.stdout(
      "Usage: sovereign-repo-standard pr-gate [dir] [--strict] [--json] [--sarif <path>] [--base <ref>] [--offline] [--staged] [--no-guardrails]\n",
    );
    return 0;
  }
  if (!assertDirOrError(parsed.targetDir, io)) return 2;
  return executePrGate(parsed, io, version);
}

async function executePrGate(
  parsed: ParsedPrGateArgs,
  io: SubcommandIo,
  version: string,
): Promise<number> {
  try {
    const report = await auditRepo(parsed.targetDir, buildPrGateOptions(parsed, version));
    return emitPrGateReport(parsed, report, io);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(msg + "\n");
    return 2;
  }
}

function emitPrGateReport(
  parsed: ParsedPrGateArgs,
  report: Awaited<ReturnType<typeof auditRepo>>,
  io: SubcommandIo,
): number {
  if (parsed.sarifPath !== undefined) writeSarifFileAtomic(parsed.sarifPath, report);
  io.stdout(formatReport(report, parsed.flags.has("--json") ? "json" : "markdown"));
  return report.passed ? 0 : 1;
}

function buildPrGateOptions(
  parsed: ParsedPrGateArgs,
  version: string,
): Parameters<typeof auditRepo>[1] {
  return {
    strict: parsed.flags.has("--strict"),
    offline: parsed.flags.has("--offline"),
    toolVersion: version,
    guardrails: {
      disabled: parsed.flags.has("--no-guardrails"),
      staged: parsed.flags.has("--staged"),
    },
    ...(parsed.baseRef !== undefined ? { baseRef: parsed.baseRef } : {}),
  };
}

function parsePrGateArgs(args: readonly string[]): ParsedPrGateArgs {
  const parsed = parseCliArgs(args, {
    command: "pr-gate",
    allowedFlags: PR_GATE_FLAGS,
    valueFlags: PR_GATE_VALUE_FLAGS,
    maxPositionals: 1,
  });
  if (parsed.error !== undefined) return { flags: parsed.flags, targetDir: ".", error: parsed.error };
  if (parsed.help) return { flags: parsed.flags, targetDir: ".", help: true };
  const baseRef = parsed.values.get("--base");
  const sarifPath = parsed.values.get("--sarif");
  return {
    flags: parsed.flags,
    targetDir: parsed.positionals[0] ?? ".",
    ...(baseRef !== undefined ? { baseRef } : {}),
    ...(sarifPath !== undefined ? { sarifPath } : {}),
  };
}

const RATCHET_USAGE = "Usage: sovereign-repo-standard ratchet init [dir] [--force] [--dry-run] [--json]\n";

/** Handle `sovereign-repo-standard ratchet init [dir] [--force] [--dry-run] [--json]`. */
export async function handleRatchetCommand(
  args: readonly string[],
  io: SubcommandIo,
  version: string,
): Promise<number> {
  const parsed = parseRatchetArgs(args, io);
  if (typeof parsed === "number") return parsed;
  if (!assertDirOrError(parsed.targetDir, io)) return 2;
  return writeRatchetFromAudit(parsed, io, version);
}

function parseRatchetArgs(
  args: readonly string[],
  io: SubcommandIo,
): { readonly targetDir: string; readonly force: boolean; readonly dryRun: boolean; readonly json: boolean } | number {
  const [sub, ...rest] = args;
  if (sub === "--help" || sub === "-h") return emitRatchetHelp(rest, io);
  if (sub !== "init") {
    io.stderr(RATCHET_USAGE);
    return 2;
  }
  return parseRatchetInitArgs(rest, io);
}

function emitRatchetHelp(rest: readonly string[], io: SubcommandIo): number {
  if (rest.length > 0) {
    io.stderr(`Unexpected argument after --help: ${String(rest[0])}\n`);
    return 2;
  }
  io.stdout(RATCHET_USAGE);
  return 0;
}

function parseRatchetInitArgs(
  rest: readonly string[],
  io: SubcommandIo,
): { readonly targetDir: string; readonly force: boolean; readonly dryRun: boolean; readonly json: boolean } | number {
  const parsed = parseCliArgs(rest, {
    command: "ratchet",
    allowedFlags: new Set(["--force", "--dry-run", "--json", "--help", "-h"]),
    valueFlags: new Set(),
    maxPositionals: 1,
  });
  if (parsed.error !== undefined) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.help) {
    io.stdout(RATCHET_USAGE);
    return 0;
  }
  return {
    targetDir: parsed.positionals[0] ?? ".",
    force: parsed.flags.has("--force"),
    dryRun: parsed.flags.has("--dry-run"),
    json: parsed.flags.has("--json"),
  };
}

async function writeRatchetFromAudit(
  parsed: { readonly targetDir: string; readonly force: boolean; readonly dryRun: boolean; readonly json: boolean },
  io: SubcommandIo,
  version: string,
): Promise<number> {
  const report = await auditRepo(parsed.targetDir, { toolVersion: version });
  if (report.metrics === undefined) {
    io.stderr("Could not compute repository metrics for ratchet baseline.\n");
    return 2;
  }
  const res = writeRatchetBaseline(parsed.targetDir, report.metrics, { force: parsed.force, dryRun: parsed.dryRun });
  return printRatchetResult(res, parsed.json, io);
}

function printRatchetResult(
  res: ReturnType<typeof writeRatchetBaseline>,
  json: boolean,
  io: SubcommandIo,
): number {
  if (json) {
    io.stdout(JSON.stringify(res, null, 2) + "\n");
    return 0;
  }
  const mode = res.dryRun ? " (dry-run)" : "";
  io.stdout(`Ratchet baseline [${res.action}]${mode}: ${res.path}\n`);
  return 0;
}

function assertDirOrError(targetDir: string, io: SubcommandIo): boolean {
  const hint = hintForUnsupportedTargetPath(targetDir);
  if (!fs.existsSync(targetDir)) {
    io.stderr(`Target path does not exist: ${targetDir}\n`);
    if (hint !== null) io.stderr(hint + "\n");
    return false;
  }
  if (!fs.statSync(targetDir).isDirectory()) {
    io.stderr(`Target path is not a directory: ${targetDir}\n`);
    if (hint !== null) io.stderr(hint + "\n");
    return false;
  }
  return true;
}
