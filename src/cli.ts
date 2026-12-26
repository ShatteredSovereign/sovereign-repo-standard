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

import * as fs from "node:fs";
import { auditRepo, TOOL_VERSION } from "./audit.js";
import { PUBLIC_REPO_CHECKLIST } from "./checklist.js";
import type { FetchLike } from "./checkUpdate.js";
import { hintForUnknownCommand, hintForUnsupportedTargetPath } from "./crossHints.js";
import { buildFeedbackDraft, REPO_URL } from "./feedback.js";
import { formatReport, writeSarifFileAtomic } from "./format.js";
import type { ReportFormat } from "./format.js";
import { handlePrGateCommand, handleRatchetCommand, handleWhatsNewCli } from "./cliCommands.js";
import { handleUpdateCommand } from "./updateCommand.js";
import type { CommandRunner } from "./updateCommand.js";
import { scaffoldRepo } from "./scaffold.js";
import type { FeedbackType, GhCommandRunner } from "./types.js";

/** Injectable process I/O and environment for deterministic CLI testing. */
export interface CliIo {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
  readonly isInteractive: boolean;
  readonly isCi: boolean;
  readonly version?: string;
  readonly fetchFn?: FetchLike;
  readonly ghRunner?: GhCommandRunner;
  /** Path of the running CLI script, used to detect the install mode. */
  readonly scriptPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly commandRunner?: CommandRunner;
  readonly cwd?: string; readonly changelogMarkdown?: string;
  readonly changelogReleases?: readonly unknown[]; readonly statePath?: string;
}

/** Return true only when interactive human output is appropriate. */
const HELP_FLAGS = new Set(["--help", "-h"]);
const VERSION_FLAGS = new Set(["--version", "-v"]);

/** Return true when CLI output is an interactive terminal outside CI, so Star and feedback links may be shown. */
export function showInteractiveFooter(io: CliIo): boolean {
  return io.isInteractive && !io.isCi;
}

/** Render CLI usage text, including Star + Feedback links ONLY in interactive non-CI mode. */
export function renderUsage(version: string, interactiveFooter: boolean): string {
  const lines = [
    `sovereign-repo-standard ${version}: audit and scaffold repositories against a senior-grade open-source bar.`,
    "",
    "Usage:",
    "  sovereign-repo-standard audit [dir] [--json] [--format text|json|markdown|sarif] [--sarif <path>] [--base <ref>] [--offline] [--strict] [--fix] [--dry-run] [--github] [--repo owner/name] [--staged] [--no-guardrails]",
    "  sovereign-repo-standard pr-gate [dir] [--strict] [--json] [--sarif <path>] [--base <ref>] [--offline] [--staged] [--no-guardrails]",
    "  sovereign-repo-standard ratchet init [dir] [--force] [--dry-run] [--json]",
    "  sovereign-repo-standard init [dir] [--owner <org>] [--name <repo>] [--pr-gate] [--force] [--dry-run] [--json]",
    "  sovereign-repo-standard checklist [--json]",
    "  sovereign-repo-standard check-update [--apply] [--dry-run] [--json]",
    "  sovereign-repo-standard update [--dry-run] [--json]",
    "  sovereign-repo-standard whats-new [--all] [--peek] [--json]",
    "  sovereign-repo-standard feedback [--type bug|feature] [--title <text>] [--summary <text>] [--json]",
    "  sovereign-repo-standard --version",
    "  sovereign-repo-standard --help",
    "",
    "Exit codes: 0 = pass, 1 = audit failed, 2 = invalid usage or input error.",
  ];
  if (interactiveFooter) {
    lines.push("");
    lines.push(`Star on GitHub: ${REPO_URL}`);
    lines.push(`Send feedback:  sovereign-repo-standard feedback  (${REPO_URL}/issues/new/choose)`);
  }
  return lines.join("\n") + "\n";
}

/** Run the CLI with the given argv (excluding node and script path). */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const version = io.version ?? TOOL_VERSION;
  const [command, ...rest] = argv;

  if (command === undefined || HELP_FLAGS.has(command)) {
    io.stdout(renderUsage(version, showInteractiveFooter(io)));
    return 0;
  }
  if (VERSION_FLAGS.has(command)) {
    io.stdout(version + "\n");
    return 0;
  }

  const handler = getCommandHandler(command);
  if (handler !== null) {
    return handler(rest, io, version);
  }

  io.stderr(`Unknown command: ${command}\n`);
  const hint = hintForUnknownCommand(command);
  if (hint !== null) io.stderr(hint + "\n");
  io.stderr("Run `sovereign-repo-standard --help` for usage.\n");
  return 2;
}

type CommandHandler = (args: readonly string[], io: CliIo, version: string) => Promise<number> | number;

function getCommandHandler(command: string): CommandHandler | null {
  const table: Record<string, CommandHandler> = {
    audit: handleAudit,
    "pr-gate": handlePrGateCommand,
    ratchet: handleRatchetCommand,
    init: (args, io) => handleInit(args, io),
    checklist: (args, io) => handleChecklist(args, io),
    "check-update": (args, io, version) => handleUpdateCommand("check-update", args, io, version),
    update: (args, io, version) => handleUpdateCommand("update", args, io, version),
    "whats-new": (args, io, version) => handleWhatsNewCli(args, io, version),
    feedback: handleFeedback,
  };
  return table[command] ?? null;
}

async function handleAudit(args: readonly string[], io: CliIo, version: string): Promise<number> {
  const parsed = parseFlags(args, new Set(["--format", "--repo", "--sarif", "--base"]));
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.flags.has("--help") || parsed.flags.has("-h")) {
    io.stdout(renderUsage(version, showInteractiveFooter(io)));
    return 0;
  }
  const targetDir = parsed.positionals[0] ?? ".";
  if (!checkTargetOrPrintError(targetDir, io)) return 2;
  const format = resolveReportFormat(parsed);
  if (format === null) {
    io.stderr("Unsupported --format value (expected text, json, markdown, or sarif)\n");
    return 2;
  }
  return executeAudit({ targetDir, format, parsed, io, version });
}

interface AuditExecInput {
  readonly targetDir: string;
  readonly format: ReportFormat;
  readonly parsed: ParsedArgs;
  readonly io: CliIo;
  readonly version: string;
}

async function executeAudit(inp: AuditExecInput): Promise<number> {
  if (inp.parsed.flags.has("--fix")) {
    scaffoldRepo(inp.targetDir, { dryRun: inp.parsed.flags.has("--dry-run") });
  }
  const sarifPath = inp.parsed.values.get("--sarif");
  try {
    const report = await auditRepo(inp.targetDir, buildAuditOptions(inp));
    if (sarifPath !== undefined) writeSarifFileAtomic(sarifPath, report);
    inp.io.stdout(formatReport(report, inp.format));
    return report.passed ? 0 : 1;
  } catch (err: unknown) {
    inp.io.stderr((err instanceof Error ? err.message : String(err)) + "\n");
    return 2;
  }
}

function buildAuditOptions(inp: AuditExecInput): Parameters<typeof auditRepo>[1] {
  const { flags, values } = inp.parsed;
  const repoSlug = values.get("--repo");
  const baseRef = values.get("--base");
  return {
    strict: flags.has("--strict"), offline: flags.has("--offline"), github: flags.has("--github"),
    toolVersion: inp.version,
    guardrails: { disabled: flags.has("--no-guardrails"), staged: flags.has("--staged") },
    ...(repoSlug !== undefined ? { repoSlug } : {}), ...(baseRef !== undefined ? { baseRef } : {}),
    ...(inp.io.ghRunner !== undefined ? { ghRunner: inp.io.ghRunner } : {}),
  };
}

function handleInit(args: readonly string[], io: CliIo): number {
  const parsed = parseFlags(args, new Set(["--owner", "--name", "--author"]));
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  const targetDir = parsed.positionals[0] ?? ".";
  if (!checkTargetOrPrintError(targetDir, io)) return 2;
  const result = scaffoldRepo(targetDir, buildScaffoldOpts(parsed));
  printScaffoldOutput(result, parsed.flags.has("--json"), io);
  return 0;
}

function buildScaffoldOpts(parsed: ParsedArgs): {
  readonly force: boolean;
  readonly dryRun: boolean;
  readonly prGate: boolean;
  readonly owner?: string;
  readonly name?: string;
  readonly author?: string;
} {
  const owner = parsed.values.get("--owner");
  const name = parsed.values.get("--name");
  const author = parsed.values.get("--author");
  return {
    force: parsed.flags.has("--force"),
    dryRun: parsed.flags.has("--dry-run"),
    prGate: parsed.flags.has("--pr-gate"),
    ...(owner !== undefined ? { owner } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(author !== undefined ? { author } : {}),
  };
}

function printScaffoldOutput(result: ReturnType<typeof scaffoldRepo>, json: boolean, io: CliIo): void {
  if (json) {
    io.stdout(JSON.stringify(result, null, 2) + "\n");
    return;
  }
  const header = result.dryRun ? "Scaffold plan (dry-run):" : "Scaffold complete:";
  const lines = [header, ...result.actions.map((a) => `  [${a.action}] ${a.path}${a.reason ? ` (${a.reason})` : ""}`)];
  io.stdout(lines.join("\n") + "\n");
}

function handleChecklist(args: readonly string[], io: CliIo): number {
  const json = args.includes("--json");
  if (json) {
    io.stdout(JSON.stringify({ items: PUBLIC_REPO_CHECKLIST }, null, 2) + "\n");
    return 0;
  }
  const lines = ["Sovereign Public-Repo Standard Checklist:", ""];
  for (const item of PUBLIC_REPO_CHECKLIST) {
    lines.push(`[${item.stage}] ${item.title} (${item.id})`);
    lines.push(`  ${item.requirement}`);
  }
  io.stdout(lines.join("\n") + "\n");
  return 0;
}

function handleFeedback(args: readonly string[], io: CliIo, version: string): number {
  const parsed = parseFlags(args, new Set(["--type", "--title", "--summary", "--expected", "--reproduce", "--logs"]));
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  const rawType = parsed.values.get("--type") ?? "bug";
  if (rawType !== "bug" && rawType !== "feature") {
    io.stderr(`Invalid --type value: ${rawType} (expected bug or feature)\n`);
    return 2;
  }
  const draft = buildFeedbackFromParsed(rawType, parsed, version);
  printFeedbackOutput(draft, parsed.flags.has("--json"), io);
  return 0;
}

function buildFeedbackFromParsed(type: FeedbackType, parsed: ParsedArgs, version: string): ReturnType<typeof buildFeedbackDraft> {
  const expected = parsed.values.get("--expected");
  const reproduce = parsed.values.get("--reproduce");
  const logs = parsed.values.get("--logs");
  return buildFeedbackDraft({
    type,
    title: parsed.values.get("--title") ?? (type === "bug" ? "Bug report" : "Feature request"),
    summary: parsed.values.get("--summary") ?? "",
    version,
    ...(expected !== undefined ? { expected } : {}),
    ...(reproduce !== undefined ? { reproduce } : {}),
    ...(logs !== undefined ? { logs } : {}),
  });
}

function printFeedbackOutput(draft: ReturnType<typeof buildFeedbackDraft>, json: boolean, io: CliIo): void {
  if (json) {
    io.stdout(JSON.stringify(draft, null, 2) + "\n");
    return;
  }
  const lines = [
    `Feedback draft ready (${draft.template}, ${String(draft.redactedCount)} sensitive item(s) redacted):`,
    `Issue URL: ${draft.url}`,
    ...(showInteractiveFooter(io) ? [`Star on GitHub: ${REPO_URL}`] : []),
  ];
  io.stdout(lines.join("\n") + "\n");
}

function validateTargetDir(targetDir: string): { readonly message: string; readonly hint: string | null } | null {
  const hint = hintForUnsupportedTargetPath(targetDir);
  if (!fs.existsSync(targetDir)) {
    return { message: `Target path does not exist: ${targetDir}`, hint };
  }
  if (!fs.statSync(targetDir).isDirectory()) {
    return { message: `Target path is not a directory: ${targetDir}`, hint };
  }
  return null;
}

interface ParsedArgs {
  readonly flags: Set<string>;
  readonly values: Map<string, string>;
  readonly positionals: string[];
  readonly error?: string;
}

function parseFlags(args: readonly string[], valueFlags: ReadonlySet<string>): ParsedArgs {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (!valueFlags.has(arg)) {
      classifySimpleArg(arg, flags, positionals);
      continue;
    }
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      return { flags, values, positionals, error: `Missing value for ${arg}` };
    }
    values.set(arg, next);
    i += 1;
  }
  return { flags, values, positionals };
}

function classifySimpleArg(arg: string, flags: Set<string>, positionals: string[]): void {
  if (arg.startsWith("-")) flags.add(arg);
  else positionals.push(arg);
}

function resolveReportFormat(parsed: ParsedArgs): ReportFormat | null {
  const raw = parsed.values.get("--format") ?? (parsed.flags.has("--json") ? "json" : "text");
  return raw === "text" || raw === "json" || raw === "markdown" || raw === "sarif" ? raw : null;
}

function checkTargetOrPrintError(targetDir: string, io: CliIo): boolean {
  const err = validateTargetDir(targetDir);
  if (err === null) return true;
  io.stderr(err.message + "\n");
  if (err.hint !== null) io.stderr(err.hint + "\n");
  return false;
}
