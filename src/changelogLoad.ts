/**
 * Load a local CHANGELOG.md for manual update checks. Zero network calls.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";

const MAX_CHANGELOG_BYTES = 1_048_576;
const MAX_ROOT_WALK = 6;

/**
 * Read CHANGELOG.md from the running package root, then the working directory.
 * Returns `null` when no readable changelog is found. Never throws.
 */
export function readLocalChangelogMarkdown(
  scriptPath: string | undefined,
  cwd: string,
): string | null {
  for (const root of candidateChangelogRoots(scriptPath, cwd)) {
    const text = readChangelogFile(path.join(root, "CHANGELOG.md"));
    if (text !== null) return text;
  }
  return null;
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
  try {
    const stat = fs.statSync(changelogAbs);
    if (!stat.isFile() || stat.size > MAX_CHANGELOG_BYTES) return null;
    return fs.readFileSync(changelogAbs, "utf8");
  } catch {
    // intentional-fallback: a missing changelog simply omits release notes.
    return null;
  }
}
