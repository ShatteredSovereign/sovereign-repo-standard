/**
 * Bounded, symlink-safe filesystem helpers for auditing untrusted repositories.
 *
 * All paths are normalized and verified to remain inside the target repository
 * root via realpath containment, preventing symlink escapes, traversal attacks,
 * and unbounded memory reads.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";

/** Default maximum bytes read from any single file (1 MiB). */
export const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;

/** Default maximum number of files visited in directory walks. */
export const DEFAULT_MAX_SCAN_FILES = 2000;

/** Default maximum directory recursion depth. */
export const DEFAULT_MAX_SCAN_DEPTH = 12;

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".cache",
  "target",
  "out",
]);

/** Outcome of a bounded file read. */
export interface BoundedReadResult {
  readonly exists: boolean;
  readonly content: string | null;
  readonly truncated: boolean;
  readonly bytesRead: number;
  readonly error?: string;
}

/**
 * Resolve a repo-relative path and guarantee it stays within the canonical rootDir.
 * Rejects null bytes, absolute escapes, ".." escapes, and symlinks pointing outside rootDir.
 */
export function resolveContainedPath(rootDir: string, relPath: string): string | null {
  if (relPath.includes("\0") || rootDir.includes("\0")) {
    return null;
  }
  const canonicalRoot = safeRealpath(rootDir);
  if (canonicalRoot === null) {
    return null;
  }
  const joined = path.resolve(canonicalRoot, relPath);
  if (!isWithinRoot(canonicalRoot, joined)) {
    return null;
  }
  const canonicalTarget = safeRealpath(joined);
  if (canonicalTarget !== null) {
    return isWithinRoot(canonicalRoot, canonicalTarget) ? canonicalTarget : null;
  }
  // File may not exist yet (e.g. scaffolding). Verify nearest existing ancestor stays inside root.
  const ancestor = nearestExistingAncestor(joined, canonicalRoot);
  if (ancestor === null) {
    return null;
  }
  const canonicalAncestor = safeRealpath(ancestor);
  if (canonicalAncestor === null || !isWithinRoot(canonicalRoot, canonicalAncestor)) {
    return null;
  }
  return joined;
}

function isWithinRoot(canonicalRoot: string, candidate: string): boolean {
  const rel = path.relative(canonicalRoot, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function safeRealpath(target: string): string | null {
  try {
    return fs.realpathSync(target);
  } catch {
    return null;
  }
}

function nearestExistingAncestor(target: string, stopAt: string): string | null {
  let current = path.dirname(target);
  for (let i = 0; i < 64; i += 1) {
    if (fs.existsSync(current)) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    if (!isWithinRoot(stopAt, parent) && parent !== stopAt) {
      return null;
    }
    current = parent;
  }
  return null;
}

/**
 * Safely read a UTF-8 text file inside rootDir with a strict byte cap.
 */
export function readRepoFileBounded(
  rootDir: string,
  relPath: string,
  maxBytes: number = DEFAULT_MAX_FILE_BYTES,
): BoundedReadResult {
  const resolved = resolveContainedPath(rootDir, relPath);
  if (resolved === null) {
    return {
      exists: false,
      content: null,
      truncated: false,
      bytesRead: 0,
      error: "Path escapes repository root or is invalid",
    };
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    return { exists: false, content: null, truncated: false, bytesRead: 0 };
  }
  if (!stat.isFile()) {
    return { exists: false, content: null, truncated: false, bytesRead: 0, error: "Not a regular file" };
  }
  const cap = Math.max(1, maxBytes);
  const toRead = Math.min(stat.size, cap);
  let fd: number | null = null;
  try {
    fd = fs.openSync(resolved, "r");
    const buf = Buffer.allocUnsafe(toRead);
    const bytesRead = fs.readSync(fd, buf, 0, toRead, 0);
    return {
      exists: true,
      content: buf.subarray(0, bytesRead).toString("utf8"),
      truncated: stat.size > cap,
      bytesRead,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to read file";
    return { exists: true, content: null, truncated: false, bytesRead: 0, error: msg };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Closing a file descriptor after read error is best-effort.
      }
    }
  }
}

/** Check whether a repo-relative regular file exists safely inside rootDir. */
export function repoFileExists(rootDir: string, relPath: string): boolean {
  const resolved = resolveContainedPath(rootDir, relPath);
  if (resolved === null) {
    return false;
  }
  try {
    return fs.statSync(resolved).isFile();
  } catch {
    return false;
  }
}

/** Options for bounded directory listing. */
export interface ListDirOptions {
  readonly maxFiles?: number;
  readonly maxDepth?: number;
}

/** Result of listing files under a repo-relative directory. */
export interface ListDirResult {
  readonly files: readonly string[];
  readonly truncated: boolean;
  readonly skippedSymlinks: number;
}

/**
 * Walk a repo-relative directory safely: ignores symlink cycles and external
 * symlinks, skips dependency/build folders, and enforces file & depth caps.
 */
export function listRepoFilesSafe(
  rootDir: string,
  relDir: string = ".",
  options: ListDirOptions = {},
): ListDirResult {
  const canonicalRoot = safeRealpath(rootDir);
  if (canonicalRoot === null) {
    return { files: [], truncated: false, skippedSymlinks: 0 };
  }
  const startAbs = resolveContainedPath(canonicalRoot, relDir);
  if (startAbs === null) {
    return { files: [], truncated: false, skippedSymlinks: 0 };
  }
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_SCAN_FILES;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_SCAN_DEPTH;
  const visitedDirs = new Set<string>();
  const files: string[] = [];
  const state = { truncated: false, skippedSymlinks: 0 };

  walkDir(canonicalRoot, startAbs, 0, maxFiles, maxDepth, visitedDirs, files, state);
  files.sort();
  return { files, truncated: state.truncated, skippedSymlinks: state.skippedSymlinks };
}

function walkDir(
  canonicalRoot: string,
  currentAbs: string,
  depth: number,
  maxFiles: number,
  maxDepth: number,
  visitedDirs: Set<string>,
  files: string[],
  state: { truncated: boolean; skippedSymlinks: number },
): void {
  if (depth > maxDepth || files.length >= maxFiles) {
    if (files.length >= maxFiles) {
      state.truncated = true;
    }
    return;
  }
  const realDir = safeRealpath(currentAbs);
  if (realDir === null || !isWithinRoot(canonicalRoot, realDir) || visitedDirs.has(realDir)) {
    return;
  }
  visitedDirs.add(realDir);

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(realDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (files.length >= maxFiles) {
      state.truncated = true;
      return;
    }
    visitEntry(canonicalRoot, realDir, entry, depth, maxFiles, maxDepth, visitedDirs, files, state);
  }
}

function visitEntry(
  canonicalRoot: string,
  realDir: string,
  entry: fs.Dirent,
  depth: number,
  maxFiles: number,
  maxDepth: number,
  visitedDirs: Set<string>,
  files: string[],
  state: { truncated: boolean; skippedSymlinks: number },
): void {
  const childAbs = path.join(realDir, entry.name);
  if (entry.isSymbolicLink()) {
    const targetReal = safeRealpath(childAbs);
    if (targetReal === null || !isWithinRoot(canonicalRoot, targetReal)) {
      state.skippedSymlinks += 1;
      return;
    }
    handleSafeEntry(canonicalRoot, targetReal, entry.name, depth, maxFiles, maxDepth, visitedDirs, files, state);
    return;
  }
  if (entry.isDirectory()) {
    if (!IGNORED_DIRS.has(entry.name)) {
      walkDir(canonicalRoot, childAbs, depth + 1, maxFiles, maxDepth, visitedDirs, files, state);
    }
  } else if (entry.isFile()) {
    files.push(toPosixRel(canonicalRoot, childAbs));
  }
}

function handleSafeEntry(
  canonicalRoot: string,
  targetReal: string,
  entryName: string,
  depth: number,
  maxFiles: number,
  maxDepth: number,
  visitedDirs: Set<string>,
  files: string[],
  state: { truncated: boolean; skippedSymlinks: number },
): void {
  try {
    const stat = fs.statSync(targetReal);
    if (stat.isDirectory()) {
      if (!IGNORED_DIRS.has(entryName)) {
        walkDir(canonicalRoot, targetReal, depth + 1, maxFiles, maxDepth, visitedDirs, files, state);
      }
    } else if (stat.isFile()) {
      files.push(toPosixRel(canonicalRoot, targetReal));
    }
  } catch {
    state.skippedSymlinks += 1;
  }
}

function toPosixRel(root: string, absPath: string): string {
  return path.relative(root, absPath).split(path.sep).join("/");
}
