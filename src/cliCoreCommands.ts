/**
 * Core CLI handlers for audit, init, checklist, and feedback.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import { auditRepo } from "./audit.js";
import { PUBLIC_REPO_CHECKLIST } from "./checklist.js";
import { renderUsage, showInteractiveFooter, type CliIo } from "./cliIo.js";
import { parseCliArgs } from "./cliFlags.js";
import { parseRootFlag } from "./sourceRoots.js";
import { hintForUnsupportedTargetPath } from "./crossHints.js";
import { buildFeedbackDraft, REPO_URL } from "./feedback.js";
import { formatReport, writeSarifFileAtomic } from "./format.js";
import type { ReportFormat } from "./format.js";
import { scaffoldRepo } from "./scaffold.js";
import type { FeedbackType } from "./types.js";

const AUDIT_VALUES = new Set(["--format", "--repo", "--sarif", "--base", "--roots", "--extension-roots", "--tsconfig", "--input"]);
const AUDIT_FLAGS = new Set([
  "--json", "--format", "--sarif", "--base", "--offline", "--strict", "--fix", "--dry-run",
  "--github", "--repo", "--staged", "--no-guardrails", "--roots", "--extension-roots", "--tsconfig",
  "--input", "--per-file-ts-errors", "--help", "-h",
]);
const INIT_VALUES = new Set(["--owner", "--name", "--author"]);
const INIT_FLAGS = new Set([
  "--owner", "--name", "--author", "--pr-gate", "--force", "--dry-run", "--json", "--help", "-h",
]);
const FEEDBACK_VALUES = new Set(["--type", "--title", "--summary", "--expected", "--reproduce", "--logs"]);
const FEEDBACK_FLAGS = new Set([...FEEDBACK_VALUES, "--json", "--help", "-h"]);

/** Handle `audit [dir]` with fail-closed flags. */
export async function handleAuditCommand(args: readonly string[], io: CliIo, version: string): Promise<number> {
  const parsed = parseCliArgs(args, {
    command: "audit",
    allowedFlags: AUDIT_FLAGS,
    valueFlags: AUDIT_VALUES,
    maxPositionals: 1,
  });
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.help) {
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
  readonly parsed: ReturnType<typeof parseCliArgs>;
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
  return {
    strict: flags.has("--strict"),
    offline: flags.has("--offline"),
    github: flags.has("--github"),
    toolVersion: inp.version,
    guardrails: { disabled: flags.has("--no-guardrails"), staged: flags.has("--staged") },
    ...optionalValue("repoSlug", values.get("--repo")),
    ...optionalValue("baseRef", values.get("--base")),
    ...cliScanScopeOptions(values, flags),
    ...(inp.io.ghRunner !== undefined ? { ghRunner: inp.io.ghRunner } : {}),
  };
}

function optionalValue<K extends string>(
  key: K,
  value: string | undefined,
): Partial<Record<K, string>> {
  return value !== undefined ? ({ [key]: value } as Partial<Record<K, string>>) : {};
}

function cliScanScopeOptions(
  values: Map<string, string>,
  flags: Set<string>,
): Parameters<typeof auditRepo>[1] {
  const roots = values.get("--roots");
  const extensionRoots = values.get("--extension-roots");
  const tsconfig = values.get("--tsconfig");
  const input = values.get("--input");
  return {
    ...(roots !== undefined ? { roots: parseRootFlag(roots) } : {}),
    ...(extensionRoots !== undefined ? { extensionRoots: parseRootFlag(extensionRoots) } : {}),
    ...(tsconfig !== undefined ? { tsconfig } : {}),
    ...(input !== undefined ? { inputs: parseRootFlag(input) } : {}),
    ...(flags.has("--per-file-ts-errors") ? { tsErrorMode: "per-file" as const } : {}),
  };
}

/** Handle `init [dir]` with fail-closed flags. */
export function handleInitCommand(args: readonly string[], io: CliIo): number {
  const parsed = parseCliArgs(args, {
    command: "init",
    allowedFlags: INIT_FLAGS,
    valueFlags: INIT_VALUES,
    maxPositionals: 1,
  });
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.help) {
    io.stdout("Usage: sovereign-repo-standard init [dir] [--owner <org>] [--name <repo>] [--pr-gate] [--force] [--dry-run] [--json]\n");
    return 0;
  }
  const targetDir = parsed.positionals[0] ?? ".";
  if (!checkTargetOrPrintError(targetDir, io)) return 2;
  const result = scaffoldRepo(targetDir, buildScaffoldOpts(parsed));
  printScaffoldOutput(result, parsed.flags.has("--json"), io);
  return 0;
}

function buildScaffoldOpts(parsed: ReturnType<typeof parseCliArgs>): {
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

/** Handle `checklist [--json]` with fail-closed flags. */
export function handleChecklistCommand(args: readonly string[], io: CliIo): number {
  const parsed = parseCliArgs(args, {
    command: "checklist",
    allowedFlags: new Set(["--json", "--help", "-h"]),
    valueFlags: new Set(),
    maxPositionals: 0,
  });
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.help) {
    io.stdout("Usage: sovereign-repo-standard checklist [--json]\n");
    return 0;
  }
  return printChecklist(parsed.flags.has("--json"), io);
}

function printChecklist(json: boolean, io: CliIo): number {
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

/** Handle `feedback` with fail-closed flags. */
export function handleFeedbackCommand(args: readonly string[], io: CliIo, version: string): number {
  const parsed = parseCliArgs(args, {
    command: "feedback",
    allowedFlags: FEEDBACK_FLAGS,
    valueFlags: FEEDBACK_VALUES,
    maxPositionals: 0,
  });
  if (parsed.error) {
    io.stderr(parsed.error + "\n");
    return 2;
  }
  if (parsed.help) {
    io.stdout("Usage: sovereign-repo-standard feedback [--type bug|feature] [--title <text>] [--summary <text>] [--json]\n");
    return 0;
  }
  return emitFeedback(parsed, io, version);
}

function emitFeedback(
  parsed: ReturnType<typeof parseCliArgs>,
  io: CliIo,
  version: string,
): number {
  const rawType = parsed.values.get("--type") ?? "bug";
  if (rawType !== "bug" && rawType !== "feature") {
    io.stderr(`Invalid --type value: ${rawType} (expected bug or feature)\n`);
    return 2;
  }
  printFeedbackOutput(buildFeedbackFromParsed(rawType, parsed, version), parsed.flags.has("--json"), io);
  return 0;
}

function buildFeedbackFromParsed(
  type: FeedbackType,
  parsed: ReturnType<typeof parseCliArgs>,
  version: string,
): ReturnType<typeof buildFeedbackDraft> {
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

function resolveReportFormat(parsed: ReturnType<typeof parseCliArgs>): ReportFormat | null {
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
