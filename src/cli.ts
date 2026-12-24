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
import { checkForUpdate } from "./checkUpdate.js";
import type { FetchLike } from "./checkUpdate.js";
import { hintForUnknownCommand, hintForUnsupportedTargetPath } from "./crossHints.js";
import { buildFeedbackDraft, REPO_URL } from "./feedback.js";
import { formatReport } from "./format.js";
import type { ReportFormat } from "./format.js";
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
}

/** Return true only when interactive human output is appropriate. */
export function showInteractiveFooter(io: CliIo): boolean {
  return io.isInteractive && !io.isCi;
}

/** Render CLI usage text, including Star + Feedback links ONLY in interactive non-CI mode. */
export function renderUsage(version: string, interactiveFooter: boolean): string {
  const lines = [
    `sovereign-repo-standard ${version} — audit and scaffold repositories against a senior-grade open-source bar.`,
    "",
    "Usage:",
    "  sovereign-repo-standard audit [dir] [--json] [--format text|json|markdown] [--strict] [--fix] [--dry-run] [--github] [--repo owner/name]",
    "  sovereign-repo-standard init [dir] [--owner <org>] [--name <repo>] [--force] [--dry-run] [--json]",
    "  sovereign-repo-standard checklist [--json]",
    "  sovereign-repo-standard check-update [--json]",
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

  if (command === undefined || command === "--help" || command === "-h") {
    io.stdout(renderUsage(version, showInteractiveFooter(io)));
    return 0;
  }
  if (command === "--version" || command === "-v") {
    io.stdout(version + "\n");
    return 0;
  }
  if (command === "audit") {
    return handleAudit(rest, io, version);
  }
  if (command === "init") {
    return handleInit(rest, io);
  }
  if (command === "checklist") {
    return handleChecklist(rest, io);
  }
  if (command === "check-update") {
    return handleCheckUpdate(rest, io, version);
  }
  if (command === "feedback") {
    return handleFeedback(rest, io, version);
  }

  io.stderr(`Unknown command: ${command}\n`);
  const hint = hintForUnknownCommand(command);
  if (hint !== null) {
    io.stderr(hint + "\n");
  }
  io.stderr("Run `sovereign-repo-standard --help` for usage.\n");
  return 2;
}

async function handleAudit(args: readonly string[], io: CliIo, version: string): Promise<number> {
  const parsed = parseFlags(args, new Set(["--format", "--repo"]));
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.flags.has("--help") || parsed.flags.has("-h")) {
    io.stdout(renderUsage(version, showInteractiveFooter(io)));
    return 0;
  }

  const targetDir = parsed.positionals[0] ?? ".";
  if (!checkTargetOrPrintError(targetDir, io)) {
    return 2;
  }

  const format = resolveReportFormat(parsed);
  if (format === null) {
    io.stderr("Unsupported --format value (expected text, json, or markdown)\n");
    return 2;
  }
  const fix = parsed.flags.has("--fix");
  const dryRun = parsed.flags.has("--dry-run");
  const strict = parsed.flags.has("--strict");
  const github = parsed.flags.has("--github");
  const repoSlug = parsed.values.get("--repo");

  if (fix) {
    scaffoldRepo(targetDir, { dryRun });
  }

  const report = await auditRepo(targetDir, {
    strict,
    github,
    toolVersion: version,
    ...(repoSlug !== undefined ? { repoSlug } : {}),
    ...(io.ghRunner !== undefined ? { ghRunner: io.ghRunner } : {}),
  });

  io.stdout(formatReport(report, format));
  return report.passed ? 0 : 1;
}

function handleInit(args: readonly string[], io: CliIo): number {
  const parsed = parseFlags(args, new Set(["--owner", "--name", "--author"]));
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  const targetDir = parsed.positionals[0] ?? ".";
  const validationErr = validateTargetDir(targetDir);
  if (validationErr !== null) {
    io.stderr(validationErr.message + "\n");
    if (validationErr.hint !== null) {
      io.stderr(validationErr.hint + "\n");
    }
    return 2;
  }

  const owner = parsed.values.get("--owner");
  const name = parsed.values.get("--name");
  const author = parsed.values.get("--author");
  const force = parsed.flags.has("--force");
  const dryRun = parsed.flags.has("--dry-run");
  const json = parsed.flags.has("--json");

  const result = scaffoldRepo(targetDir, {
    force,
    dryRun,
    ...(owner !== undefined ? { owner } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(author !== undefined ? { author } : {}),
  });

  if (json) {
    io.stdout(JSON.stringify(result, null, 2) + "\n");
    return 0;
  }

  const header = result.dryRun ? "Scaffold plan (dry-run):" : "Scaffold complete:";
  const lines = [header];
  for (const act of result.actions) {
    const suffix = act.reason ? ` (${act.reason})` : "";
    lines.push(`  [${act.action}] ${act.path}${suffix}`);
  }
  io.stdout(lines.join("\n") + "\n");
  return 0;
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

async function handleCheckUpdate(args: readonly string[], io: CliIo, version: string): Promise<number> {
  const json = args.includes("--json");
  const result = await checkForUpdate({
    currentVersion: version,
    ...(io.fetchFn !== undefined ? { fetchFn: io.fetchFn } : {}),
  });

  if (json) {
    io.stdout(JSON.stringify(result, null, 2) + "\n");
    return result.error ? 1 : 0;
  }

  if (result.error) {
    io.stderr(`Update check failed: ${result.error}\n`);
    return 1;
  }
  if (result.updateAvailable && result.latestVersion) {
    io.stdout(
      `Update available: ${result.currentVersion} -> ${result.latestVersion}\nRun: npm install -g ${result.packageName}@latest\n`,
    );
  } else {
    io.stdout(`${result.packageName} ${result.currentVersion} is up to date.\n`);
  }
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
  const type: FeedbackType = rawType;
  const title = parsed.values.get("--title") ?? (type === "bug" ? "Bug report" : "Feature request");
  const summary = parsed.values.get("--summary") ?? "";
  const expected = parsed.values.get("--expected");
  const reproduce = parsed.values.get("--reproduce");
  const logs = parsed.values.get("--logs");

  const draft = buildFeedbackDraft({
    type,
    title,
    summary,
    version,
    ...(expected !== undefined ? { expected } : {}),
    ...(reproduce !== undefined ? { reproduce } : {}),
    ...(logs !== undefined ? { logs } : {}),
  });

  if (parsed.flags.has("--json")) {
    io.stdout(JSON.stringify(draft, null, 2) + "\n");
    return 0;
  }

  const lines = [
    `Feedback draft ready (${draft.template}, ${String(draft.redactedCount)} sensitive item(s) redacted):`,
    `Issue URL: ${draft.url}`,
  ];
  if (showInteractiveFooter(io)) {
    lines.push(`Star on GitHub: ${REPO_URL}`);
  }
  io.stdout(lines.join("\n") + "\n");
  return 0;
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
    if (valueFlags.has(arg)) {
      const next = args[i + 1];
      if (next === undefined || next.startsWith("--")) {
        return { flags, values, positionals, error: `Missing value for ${arg}` };
      }
      values.set(arg, next);
      i += 1;
    } else if (arg.startsWith("-")) {
      flags.add(arg);
    } else {
      positionals.push(arg);
    }
  }
  return { flags, values, positionals };
}

function resolveReportFormat(parsed: ParsedArgs): ReportFormat | null {
  const raw = parsed.values.get("--format") ?? (parsed.flags.has("--json") ? "json" : "text");
  return raw === "text" || raw === "json" || raw === "markdown" ? raw : null;
}

function checkTargetOrPrintError(targetDir: string, io: CliIo): boolean {
  const err = validateTargetDir(targetDir);
  if (err === null) return true;
  io.stderr(err.message + "\n");
  if (err.hint !== null) io.stderr(err.hint + "\n");
  return false;
}
