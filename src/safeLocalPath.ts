/**
 * Fail-closed local path guard for changelog and What's New state files.
 * Refuses vault, secret, and sensitive paths, NUL bytes, encoded traversal,
 * and symlink targets, while allowing ancestor OS symlinks such as macOS
 * `/var` -> `/private/var`.
 *
 * @packageDocumentation
 */

import { lstatSync, realpathSync, type Stats } from "node:fs";
import * as path from "node:path";

/** Outcome of a fail-closed local path inspection. */
export type SafeLocalPathResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: string };

const VAULT_SEGMENTS: ReadonlySet<string> = new Set([
  "vault",
  "vaults",
  ".vault",
  "sovereign-vault",
  ".sovereign-vault",
]);
const SENSITIVE_SEGMENTS: ReadonlySet<string> = new Set([".env", "secrets", ".secrets"]);
const ENCODED_TRAVERSAL = /%(?:2e){2}|%2e%2e|%2f|%5c/i;
const ENV_BASENAME = /^\.env(?:\..+)?$/i;
const MAX_ANCESTOR_DEPTH = 64;

/**
 * Validate a local changelog or state path and return a native resolved path.
 * Never throws: unsafe or unreadable paths return `{ ok: false }`.
 */
export function inspectSafeLocalPath(filePath: unknown, label: string): SafeLocalPathResult {
  const raw = requirePathString(filePath, label);
  if (!raw.ok) return raw;
  const hostile = rejectHostileEncoding(raw.path, label);
  if (hostile !== null) return hostile;
  const vault = rejectSensitivePath(raw.path, label);
  if (vault !== null) return vault;
  if (isForeignWindowsPath(raw.path)) return { ok: true, path: preserveNativeSeparators(raw.path, raw.path) };
  return inspectResolvedPath(raw.path, label);
}

function requirePathString(filePath: unknown, label: string): SafeLocalPathResult {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    return { ok: false, reason: `${label} path must be a non-empty string` };
  }
  return { ok: true, path: filePath };
}

function rejectHostileEncoding(raw: string, label: string): SafeLocalPathResult | null {
  if (raw.includes("\0")) return { ok: false, reason: `${label} path must not contain NUL bytes` };
  if (ENCODED_TRAVERSAL.test(raw) || decodedHasTraversal(raw)) {
    return { ok: false, reason: `${label} path must not contain encoded traversal` };
  }
  return null;
}

function decodedHasTraversal(raw: string): boolean {
  try {
    const decoded = decodeURIComponent(raw);
    return decoded !== raw && pathSegments(decoded).includes("..");
  } catch {
    // intentional-fallback: malformed percent-encoding is treated as hostile input.
    return /%/.test(raw);
  }
}

function inspectResolvedPath(raw: string, label: string): SafeLocalPathResult {
  const resolved = path.resolve(raw);
  const sensitive = rejectSensitivePath(resolved, label);
  if (sensitive !== null) return sensitive;
  const symlink = rejectSymlinkTarget(resolved, label);
  if (symlink !== null) return symlink;
  const escape = rejectSymlinkEscape(resolved, label);
  if (escape !== null) return escape;
  return { ok: true, path: preserveNativeSeparators(raw, resolved) };
}

function rejectSensitivePath(filePath: string, label: string): SafeLocalPathResult | null {
  const segments = pathSegments(filePath);
  if (segments.some((segment) => VAULT_SEGMENTS.has(segment.toLowerCase()))) {
    return { ok: false, reason: `${label} path refuses vault directories` };
  }
  if (hasSovereignVault(segments) || segments.some((segment) => isSensitiveSegment(segment))) {
    return { ok: false, reason: `${label} path refuses secret or sensitive paths` };
  }
  return null;
}

function hasSovereignVault(segments: readonly string[]): boolean {
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (segments[i]?.toLowerCase() === ".sovereign" && segments[i + 1]?.toLowerCase() === "vault") return true;
  }
  return false;
}

function isSensitiveSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  return SENSITIVE_SEGMENTS.has(lower) || ENV_BASENAME.test(segment);
}

function pathSegments(filePath: string): string[] {
  return filePath.split(/[\\/]/).filter((part) => part.length > 0);
}

function isForeignWindowsPath(filePath: string): boolean {
  return process.platform !== "win32" && (/^[a-zA-Z]:[\\/]/.test(filePath) || filePath.includes("\\"));
}

function rejectSymlinkTarget(resolved: string, label: string): SafeLocalPathResult | null {
  try {
    if (lstatSync(resolved).isSymbolicLink()) {
      return { ok: false, reason: `${label} path refuses symbolic links` };
    }
    return null;
  } catch (err: unknown) {
    if (isMissingPath(err)) return null;
    return { ok: false, reason: `Cannot inspect ${label} path` };
  }
}

function rejectSymlinkEscape(resolved: string, label: string): SafeLocalPathResult | null {
  let current = path.dirname(resolved);
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    const inspected = inspectAncestor(current, label);
    if (inspected !== null) return inspected;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

function inspectAncestor(current: string, label: string): SafeLocalPathResult | null {
  try {
    return inspectAncestorStat(lstatSync(current), current, label);
  } catch (err: unknown) {
    if (isMissingPath(err)) return null;
    return { ok: false, reason: `Cannot inspect ${label} path` };
  }
}

function inspectAncestorStat(stat: Stats, current: string, label: string): SafeLocalPathResult | null {
  if (stat.isSymbolicLink()) return rejectSensitivePath(safeRealpath(current) ?? current, label);
  if (!stat.isDirectory()) return { ok: false, reason: `${label} path parent is not a directory` };
  return null;
}

function safeRealpath(target: string): string | null {
  try {
    return realpathSync(target);
  } catch {
    // intentional-fallback: an unreadable ancestor is handled by the caller.
    return null;
  }
}

function preserveNativeSeparators(original: string, resolved: string): string {
  if (original.includes("\\") || /^[a-zA-Z]:/.test(original)) return resolved.replace(/\//g, "\\");
  return resolved;
}

function isMissingPath(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}
