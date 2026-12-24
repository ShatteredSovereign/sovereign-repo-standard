/**
 * Extended CLI subcommand handlers: pr-gate and ratchet init.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import { auditRepo } from "./audit.js";
import { hintForUnsupportedTargetPath } from "./crossHints.js";
import { formatReport } from "./format.js";
import { writeRatchetBaseline } from "./ratchet.js";

/** Minimal I/O interface needed by extended CLI subcommands. */
export interface SubcommandIo {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
}

/** Handle `sovereign-repo-standard pr-gate [dir] [--strict] [--json]`. */
export async function handlePrGateCommand(
  args: readonly string[],
  io: SubcommandIo,
  version: string,
): Promise<number> {
  const strict = args.includes("--strict");
  const json = args.includes("--json");
  const targetDir = args.find((a) => !a.startsWith("-")) ?? ".";
  if (!assertDirOrError(targetDir, io)) return 2;

  const report = await auditRepo(targetDir, {
    strict,
    toolVersion: version,
    guardrails: { disabled: args.includes("--no-guardrails"), staged: args.includes("--staged") },
  });
  io.stdout(formatReport(report, json ? "json" : "markdown"));
  return report.passed ? 0 : 1;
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
