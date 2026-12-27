/**
 * Load a local CHANGELOG.md for manual update checks. Zero network calls.
 * Explicit paths are refused when they are symlinks or sensitive locations.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { inspectSafeLocalPath } from "./safeLocalPath.js";

const MAX_CHANGELOG_BYTES = 1_048_576;
const MAX_ROOT_WALK = 6;

/** Result of loading a local changelog, including a fail-closed path error. */
export interface ChangelogLoadResult {
  readonly markdown: string | null;
  readonly error?: string;
}

/**
 * Read CHANGELOG.md from the running package root, then the working directory.
 * Returns `null` when no readable changelog is found. Never throws.
 */
export function readLocalChangelogMarkdown(
  scriptPath: string | undefined,
  cwd: string,
): string | null {
  return loadLocalChangelog({
    cwd,
    ...(scriptPath !== undefined ? { scriptPath } : {}),
  }).markdown;
}

/**
 * Load a changelog from an explicit path or the local package roots.
 * Unsafe explicit paths fail closed with an error string.
 */
export function loadLocalChangelog(input: {
  readonly explicitPath?: string;
  readonly scriptPath?: string;
  readonly cwd?: string;
}): ChangelogLoadResult {
  if (input.explicitPath !== undefined) return readExplicitChangelog(input.explicitPath);
  for (const root of candidateChangelogRoots(input.scriptPath, input.cwd ?? "")) {
    const text = readChangelogFile(path.join(root, "CHANGELOG.md"));
    if (text !== null) return { markdown: text };
  }
  return { markdown: null };
}

function readExplicitChangelog(explicitPath: string): ChangelogLoadResult {
  const safe = inspectSafeLocalPath(explicitPath, "changelog");
  if (!safe.ok) return { markdown: null, error: safe.reason };
  const text = readChangelogFile(safe.path);
  if (text === null) return { markdown: null, error: "Unable to read local CHANGELOG.md" };
  return { markdown: text };
}

function candidateChangelogRoots(scriptPath: string | undefined, cwd: string): string[] {
  const roots: string[] = [];
  const packageRoot = findPackageRoot(scriptPath);
  if (packageRoot !== null) roots.push(packageRoot);
  if (cwd.trim() !== "" && !roots.includes(path.resolve(cwd))) roots.push(path.resolve(cwd));
  return roots;
}

function findPackageRoot(scriptPath: string | undefined): string | null {
  if (scriptPath === undefined || scriptPath.trim() === "") return null;
  let dir = path.dirname(path.resolve(scriptPath));
  for (let i = 0; i < MAX_ROOT_WALK; i += 1) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function readChangelogFile(changelogAbs: string): string | null {
  const safe = inspectSafeLocalPath(changelogAbs, "changelog");
  if (!safe.ok) return null;
  try {
    const stat = fs.lstatSync(safe.path);
    if (!stat.isFile() || stat.size > MAX_CHANGELOG_BYTES) return null;
    return fs.readFileSync(safe.path, "utf8");
  } catch {
    // intentional-fallback: a missing changelog simply omits release notes.
    return null;
  }
}
