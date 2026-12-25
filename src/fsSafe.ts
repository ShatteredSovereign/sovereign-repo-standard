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

/** Maximum parent-directory steps walked when locating an existing ancestor. */
const MAX_ANCESTOR_WALK = 64;

/** Default maximum bytes read from any single file (1 MiB). */
export const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;

/** Default maximum number of files visited in directory walks. */
export const DEFAULT_MAX_SCAN_FILES = 2000;

/** Default maximum directory recursion depth. */
export const DEFAULT_MAX_SCAN_DEPTH = 12;

/** Directory names excluded from recursive repository walks. */
export const IGNORED_DIRS: ReadonlySet<string> = new Set([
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
  if (relPath.includes("\0") || rootDir.includes("\0")) return null;
  const canonicalRoot = safeRealpath(rootDir);
  if (canonicalRoot === null) return null;
  const joined = path.resolve(canonicalRoot, relPath);
  if (!isWithinRoot(canonicalRoot, joined)) return null;
  return verifyContainedTarget(canonicalRoot, joined);
}

function verifyContainedTarget(canonicalRoot: string, joined: string): string | null {
  const canonicalTarget = safeRealpath(joined);
  if (canonicalTarget !== null) {
    return isWithinRoot(canonicalRoot, canonicalTarget) ? canonicalTarget : null;
  }
  const ancestor = nearestExistingAncestor(joined, canonicalRoot);
  if (ancestor === null) return null;
  const canonicalAncestor = safeRealpath(ancestor);
  return canonicalAncestor !== null && isWithinRoot(canonicalRoot, canonicalAncestor) ? joined : null;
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
  for (let i = 0; i < MAX_ANCESTOR_WALK; i += 1) {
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

const NOFOLLOW_FLAG = (fs.constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const READ_OPEN_FLAGS = fs.constants.O_RDONLY | NOFOLLOW_FLAG;

/**
 * Safely read a UTF-8 text file inside rootDir with a strict byte cap.
 */
export function readRepoFileBounded(
  rootDir: string,
  relPath: string,
  maxBytes: number = DEFAULT_MAX_FILE_BYTES,
): BoundedReadResult {
  if (!Number.isFinite(maxBytes) || maxBytes < 1) {
    return emptyRead(false, "maxBytes must be a finite positive number");
  }
  const resolved = resolveContainedPath(rootDir, relPath);
  if (resolved === null) {
    return emptyRead(false, "Path escapes repository root or is invalid");
  }
  return readFdBounded(resolved, Math.floor(maxBytes));
}

function readFdBounded(resolved: string, cap: number): BoundedReadResult {
  let fd: number | null = null;
  try {
    fd = fs.openSync(resolved, READ_OPEN_FLAGS);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return emptyRead(false, "Not a regular file");
    const toRead = Math.min(stat.size, cap);
    const buf = Buffer.allocUnsafe(toRead);
    const bytesRead = fs.readSync(fd, buf, 0, toRead, 0);
    return { exists: true, content: buf.subarray(0, bytesRead).toString("utf8"), truncated: stat.size > cap, bytesRead };
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return emptyRead(false);
    return emptyRead(true, err instanceof Error ? err.message : "Failed to read file");
  } finally {
    closeFdBestEffort(fd);
  }
}

function closeFdBestEffort(fd: number | null): void {
  if (fd === null) return;
  try {
    fs.closeSync(fd);
  } catch {
    // Closing a file descriptor after read error is best-effort.
  }
}


function emptyRead(exists: boolean, error?: string): BoundedReadResult {
  return { exists, content: null, truncated: false, bytesRead: 0, ...(error !== undefined ? { error } : {}) };
}

/** Return true when relPath resolves inside rootDir and exists on disk. */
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
  readonly skippedDepth: number;
  readonly unreadableDirs: readonly string[];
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
    return { files: [], truncated: false, skippedSymlinks: 0, skippedDepth: 0, unreadableDirs: [] };
  }
  const startAbs = resolveContainedPath(canonicalRoot, relDir);
  if (startAbs === null) {
    return { files: [], truncated: false, skippedSymlinks: 0, skippedDepth: 0, unreadableDirs: [] };
  }
  const walkCtx: WalkContext = {
    canonicalRoot,
    maxFiles: finiteNonNegativeOr(options.maxFiles, DEFAULT_MAX_SCAN_FILES),
    maxDepth: finiteNonNegativeOr(options.maxDepth, DEFAULT_MAX_SCAN_DEPTH),
    visitedDirs: new Set<string>(),
    files: [],
    truncated: false,
    skippedSymlinks: 0,
    skippedDepth: 0,
    unreadableDirs: [],
  };
  walkDir(walkCtx, startAbs, 0);
  walkCtx.files.sort();
  walkCtx.unreadableDirs.sort();
  return {
    files: walkCtx.files,
    truncated: walkCtx.truncated,
    skippedSymlinks: walkCtx.skippedSymlinks,
    skippedDepth: walkCtx.skippedDepth,
    unreadableDirs: walkCtx.unreadableDirs,
  };
}

interface WalkContext {
  readonly canonicalRoot: string;
  readonly maxFiles: number;
  readonly maxDepth: number;
  readonly visitedDirs: Set<string>;
  readonly files: string[];
  truncated: boolean;
  skippedSymlinks: number;
  skippedDepth: number;
  readonly unreadableDirs: string[];
}

function walkDir(w: WalkContext, currentAbs: string, depth: number): void {
  if (depth > w.maxDepth) {
    w.skippedDepth += 1;
    w.truncated = true;
    return;
  }
  if (w.files.length >= w.maxFiles) {
    w.truncated = true;
    return;
  }
  const realDir = safeRealpath(currentAbs);
  if (realDir === null || !isWithinRoot(w.canonicalRoot, realDir) || w.visitedDirs.has(realDir)) return;
  w.visitedDirs.add(realDir);
  const entries = readDirSorted(w, realDir);
  for (const entry of entries) {
    if (w.files.length >= w.maxFiles) {
      w.truncated = true;
      return;
    }
    visitEntry(w, realDir, entry, depth);
  }
}

function readDirSorted(w: WalkContext, realDir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(realDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    // intentional-fallback: unreadable directory is recorded in w.unreadableDirs so scan completeness fails closed.
    w.unreadableDirs.push(toPosixRel(w.canonicalRoot, realDir) || ".");
    return [];
  }
}

function visitEntry(w: WalkContext, realDir: string, entry: fs.Dirent, depth: number): void {
  const entryAbs = path.join(realDir, entry.name);
  if (entry.isSymbolicLink()) {
    const targetReal = safeRealpath(entryAbs);
    if (targetReal === null || !isWithinRoot(w.canonicalRoot, targetReal)) {
      w.skippedSymlinks += 1;
      return;
    }
    handleSafeEntry(w, targetReal, entry.name, depth);
    return;
  }
  if (entry.isDirectory()) {
    if (!IGNORED_DIRS.has(entry.name)) walkDir(w, entryAbs, depth + 1);
    return;
  }
  if (entry.isFile()) {
    w.files.push(toPosixRel(w.canonicalRoot, entryAbs));
  }
}

function handleSafeEntry(w: WalkContext, targetReal: string, entryName: string, depth: number): void {
  const stat = safeStatFile(targetReal);
  if (stat === null) {
    w.skippedSymlinks += 1;
    return;
  }
  if (stat.isDirectory()) {
    if (!IGNORED_DIRS.has(entryName)) walkDir(w, targetReal, depth + 1);
    return;
  }
  if (stat.isFile()) {
    w.files.push(toPosixRel(w.canonicalRoot, targetReal));
  }
}

function toPosixRel(root: string, absPath: string): string {
  return path.relative(root, absPath).split(path.sep).join("/");
}

function finiteNonNegativeOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function safeStatFile(target: string): fs.Stats | null {
  try {
    return fs.statSync(target);
  } catch {
    return null;
  }
}
