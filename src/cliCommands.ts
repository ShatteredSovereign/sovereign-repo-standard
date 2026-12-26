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
}

const PR_GATE_VALUE_FLAGS = new Set(["--base", "--sarif"]);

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
  const flags = new Set<string>();
  const positionals: string[] = [];
  const values = new Map<string, string>();
  let idx = 0;

  while (idx < args.length) {
    const step = consumePrGateArg(args, idx, { flags, positionals, values });
    if (step.error !== undefined) {
      return { flags, targetDir: ".", error: step.error };
    }
    idx = step.nextIndex;
  }
  return finalizePrGateArgs(flags, positionals, values);
}

function consumePrGateArg(
  args: readonly string[],
  idx: number,
  acc: { readonly flags: Set<string>; readonly positionals: string[]; readonly values: Map<string, string> },
): { readonly nextIndex: number; readonly error?: string } {
  const arg = args[idx] ?? "";
  if (!PR_GATE_VALUE_FLAGS.has(arg)) {
    if (arg.startsWith("-")) acc.flags.add(arg);
    else acc.positionals.push(arg);
    return { nextIndex: idx + 1 };
  }
  const next = args[idx + 1];
  if (next === undefined || next.startsWith("--")) {
    return { nextIndex: idx + 1, error: `Missing value for ${arg}` };
  }
  acc.values.set(arg, next);
  return { nextIndex: idx + 2 };
}

function finalizePrGateArgs(
  flags: Set<string>,
  positionals: readonly string[],
  values: ReadonlyMap<string, string>,
): ParsedPrGateArgs {
  const baseRef = values.get("--base");
  const sarifPath = values.get("--sarif");
  return {
    flags,
    targetDir: positionals[0] ?? ".",
    ...(baseRef !== undefined ? { baseRef } : {}),
    ...(sarifPath !== undefined ? { sarifPath } : {}),
  };
}

/** Handle `sovereign-repo-standard ratchet init [dir] [--force] [--dry-run] [--json]`. */
export async function handleRatchetCommand(
  args: readonly string[],
  io: SubcommandIo,
  version: string,
): Promise<number> {
  const [sub, ...rest] = args;
  if (sub !== "init") {
    io.stderr("Usage: sovereign-repo-standard ratchet init [dir] [--force] [--dry-run] [--json]\n");
    return 2;
  }
  const force = rest.includes("--force");
  const dryRun = rest.includes("--dry-run");
  const json = rest.includes("--json");
  const targetDir = rest.find((a) => !a.startsWith("-")) ?? ".";
  if (!assertDirOrError(targetDir, io)) return 2;

  const report = await auditRepo(targetDir, { toolVersion: version });
  if (report.metrics === undefined) {
    io.stderr("Could not compute repository metrics for ratchet baseline.\n");
    return 2;
  }
  const res = writeRatchetBaseline(targetDir, report.metrics, { force, dryRun });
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
