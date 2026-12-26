/**
 * Local first-launch What's New state. Reads and writes a caller-supplied
 * state file only. Never phones home and refuses sensitive vault directories.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { compareSemver } from "./checkUpdate.js";
import { normalizeVersion } from "./changelogParse.js";

/** On-disk What's New state. */
export interface WhatsNewStateFile {
  readonly lastSeenVersion: string;
}

const STATE_FILE_MODE = 0o600;
const MAX_STATE_BYTES = 4096;
const VAULT_SEGMENTS = new Set(["vault", "vaults", ".vault", "sovereign-vault", ".sovereign-vault"]);

/**
 * Resolve the default local state path from injected environment values.
 * Callers may override with `SOVEREIGN_WHATS_NEW_STATE`.
 */
export function resolveWhatsNewStatePath(
  env: Readonly<Record<string, string | undefined>>,
  homedir: string,
): string {
  const override = env.SOVEREIGN_WHATS_NEW_STATE?.trim();
  if (override !== undefined && override !== "") return override;
  const xdg = env.XDG_CONFIG_HOME?.trim();
  const base = xdg !== undefined && xdg !== "" ? xdg : path.join(homedir, ".config");
  return path.join(base, "sovereign-repo-standard", "whats-new.json");
}

/**
 * Read the last seen version from a local state file.
 * Missing, unreadable, malformed, or vault paths return `null`.
 */
export function readLastSeenVersion(statePath: unknown): string | null {
  const resolved = safeStatePath(statePath);
  if (resolved === null) return null;
  const raw = readStateFile(resolved);
  if (raw === null) return null;
  return parseLastSeenVersion(raw);
}

/**
 * Persist `version` as seen. Returns false when the path is unsafe or the
 * write fails. Never throws.
 */
export function markVersionSeen(statePath: unknown, version: unknown): boolean {
  const resolved = safeStatePath(statePath);
  const normalized = normalizeVersion(version);
  if (resolved === null || normalized === null) return false;
  return writeStateFile(resolved, normalized);
}

/**
 * Return true when a dismissible What's New report should be shown for
 * `currentVersion`. First launch (no last-seen version) returns true.
 */
export function shouldShowWhatsNew(statePath: unknown, currentVersion: unknown): boolean {
  const current = normalizeVersion(currentVersion);
  if (current === null) return false;
  const lastSeen = readLastSeenVersion(statePath);
  if (lastSeen === null) return true;
  return compareSemver(current, lastSeen) > 0;
}

function safeStatePath(statePath: unknown): string | null {
  if (typeof statePath !== "string" || statePath.trim() === "" || statePath.includes("\0")) return null;
  const resolved = path.resolve(statePath);
  return isVaultPath(resolved) ? null : resolved;
}

function isVaultPath(resolved: string): boolean {
  return resolved.split(/[\\/]/).some((segment) => VAULT_SEGMENTS.has(segment.toLowerCase()));
}

function readStateFile(resolved: string): string | null {
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > MAX_STATE_BYTES) return null;
    return fs.readFileSync(resolved, "utf8");
  } catch {
    // intentional-fallback: missing or unreadable state is treated as unseen.
    return null;
  }
}

function parseLastSeenVersion(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as { lastSeenVersion?: unknown };
    return normalizeVersion(parsed.lastSeenVersion);
  } catch {
    // intentional-fallback: malformed state is treated as unseen.
    return null;
  }
}

function writeStateFile(resolved: string, version: string): boolean {
  const payload = JSON.stringify({ lastSeenVersion: version }, null, 2) + "\n";
  const tmp = resolved + ".tmp";
  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(tmp, payload, { encoding: "utf8", mode: STATE_FILE_MODE });
    fs.renameSync(tmp, resolved);
    return true;
  } catch {
    // intentional-fallback: a failed local write leaves the previous state intact.
    return false;
  }
}
