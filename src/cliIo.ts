/**
 * Shared CLI I/O contract and usage text for sovereign-repo-standard.
 *
 * @packageDocumentation
 */

import type { FetchLike } from "./checkUpdate.js";
import { REPO_URL } from "./feedback.js";
import type { CommandRunner } from "./updateCommand.js";
import type { GhCommandRunner } from "./types.js";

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
  readonly cwd?: string;
  readonly changelogMarkdown?: string;
  readonly changelogReleases?: readonly unknown[];
  readonly statePath?: string;
}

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
    "  sovereign-repo-standard audit [dir] [--json] [--format text|json|markdown|sarif] [--sarif <path>] [--base <ref>] [--offline] [--strict] [--fix] [--dry-run] [--github] [--repo owner/name] [--staged] [--no-guardrails] [--roots <dirs>] [--extension-roots <dirs>] [--tsconfig <path>] [--input <paths>] [--per-file-ts-errors]",
    "  sovereign-repo-standard pr-gate [dir] [--strict] [--json] [--sarif <path>] [--base <ref>] [--offline] [--staged] [--no-guardrails] [--roots <dirs>] [--extension-roots <dirs>] [--tsconfig <path>] [--input <paths>] [--per-file-ts-errors]",
    "  sovereign-repo-standard ratchet init [dir] [--force] [--dry-run] [--json] [--per-file] [--roots <dirs>] [--extension-roots <dirs>] [--tsconfig <path>]",
    "  sovereign-repo-standard init [dir] [--owner <org>] [--name <repo>] [--pr-gate] [--force] [--dry-run] [--json]",
    "  sovereign-repo-standard checklist [--json]",
    "  sovereign-repo-standard check-update [--from <ver>] [--to <ver>] [--changelog <path>] [--json]",
    "  sovereign-repo-standard update [--apply] [--dry-run] [--json]",
    "  sovereign-repo-standard whats-new [--all] [--peek] [--dismiss] [--state <path>] [--changelog <path>] [--json]",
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
