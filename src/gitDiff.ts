/**
 * Strict git ref validation and PR diff file scoping for `--base <ref>`.
 *
 * Fails closed on invalid/injected refs or git errors (FM-001, FM-010).
 *
 * @packageDocumentation
 */

import { execFileSync } from "node:child_process";

const GIT_DIFF_TIMEOUT_MS = 30_000;
const GIT_DIFF_MAX_BUFFER = 32 * 1024 * 1024;
const SAFE_REF_RE = /^[A-Za-z0-9._/@^~-]+$/;

/** Injectable runner for deterministic PR diff tests. */
export interface GitDiffRunner {
  (rootDir: string, baseRef: string): {
    readonly files: readonly string[];
    readonly error?: string;
  };
}

/**
 * Validate a git ref strictly against option injection and shell metacharacters.
 * Throws an Error with a clear diagnostic message on any unsafe ref.
 */
export function validateGitRef(rawRef: string): string {
  const ref = rawRef.trim();
  if (ref.length === 0) {
    throw new Error("Invalid --base ref: value cannot be empty.");
  }
  if (ref.startsWith("-")) {
    throw new Error(`Invalid --base ref "${ref}": refs must not start with '-'.`);
  }
  if (!SAFE_REF_RE.test(ref) || hasForbiddenRefPattern(ref)) {
    throw new Error(`Invalid --base ref "${ref}": contains disallowed characters or sequences.`);
  }
  return ref;
}

function hasForbiddenRefPattern(ref: string): boolean {
  if (ref.includes("..") || ref.includes("@{") || ref.includes("//")) return true;
  return ref.startsWith("/") || ref.endsWith("/") || ref.endsWith(".") || ref.endsWith(".lock");
}

/**
 * List repository-relative POSIX file paths added, copied, modified, or renamed
 * in `<baseRef>...HEAD`. Fails closed if git diff fails.
 */
export function listChangedFilesSinceBase(
  rootDir: string,
  rawBaseRef: string,
  runner?: GitDiffRunner,
): readonly string[] {
  const baseRef = validateGitRef(rawBaseRef);
  const outcome = runner !== undefined ? runner(rootDir, baseRef) : runGitDiff(rootDir, baseRef);
  if (outcome.error !== undefined) {
    throw new Error(`Failed to resolve --base "${baseRef}" diff: ${outcome.error}`);
  }
  return normalizeChangedPaths(outcome.files);
}

function runGitDiff(
  rootDir: string,
  baseRef: string,
): { readonly files: readonly string[]; readonly error?: string } {
  try {
    const stdout = execFileSync(
      "git",
      ["diff", "--name-only", "--diff-filter=ACMR", "-z", `${baseRef}...HEAD`],
      {
        cwd: rootDir,
        encoding: "utf8",
        maxBuffer: GIT_DIFF_MAX_BUFFER,
        timeout: GIT_DIFF_TIMEOUT_MS,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const files = stdout.split("\0").filter((entry) => entry.length > 0);
    return { files };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { files: [], error: msg };
  }
}

function normalizeChangedPaths(files: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const file of files) {
    const normalized = file.split("\\").join("/").replace(/^\.\//, "");
    if (normalized.length > 0) unique.add(normalized);
  }
  return [...unique].sort();
}
