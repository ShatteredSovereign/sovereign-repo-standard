/**
 * Local first-launch What's New state. Reads and writes a caller-supplied
 * state file only. Never phones home and refuses vault, secret, sensitive,
 * and symlink paths.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { compareSemver } from "./checkUpdate.js";
import { normalizeVersion } from "./changelogParse.js";
import { inspectSafeLocalPath } from "./safeLocalPath.js";

/** On-disk What's New state. */
export interface WhatsNewStateFile {
  readonly lastSeenVersion: string | null;
  readonly dismissedVersion: string | null;
}

const STATE_FILE_MODE = 0o600;
const MAX_STATE_BYTES = 4096;

/** Empty What's New state for a first launch. */
export function emptyWhatsNewState(): WhatsNewStateFile {
  return { lastSeenVersion: null, dismissedVersion: null };
}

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
 * Missing, unreadable, malformed, or unsafe paths return `null`.
 */
export function readLastSeenVersion(statePath: unknown): string | null {
  return loadWhatsNewState(statePath).lastSeenVersion;
}

/** Load What's New state; missing, malformed, or unsafe files look like first launch. */
export function loadWhatsNewState(statePath: unknown): WhatsNewStateFile {
  const resolved = safeStatePath(statePath);
  if (resolved === null) return emptyWhatsNewState();
  const raw = readStateFile(resolved);
  if (raw === null) return emptyWhatsNewState();
  return parseState(raw);
}

/**
 * Persist `version` as seen and dismissed. Returns false when the path is
 * unsafe or the write fails. Never throws.
 */
export function markVersionSeen(statePath: unknown, version: unknown): boolean {
  const resolved = safeStatePath(statePath);
  const normalized = normalizeVersion(version);
  if (resolved === null || normalized === null) return false;
  return writeStateFile(resolved, normalized);
}

/**
 * Return true when a dismissible What's New report should be shown for
 * `currentVersion`. First launch (no dismissed/seen version) returns true.
 */
export function shouldShowWhatsNew(statePath: unknown, currentVersion: unknown): boolean {
  const current = normalizeVersion(currentVersion);
  if (current === null) return false;
  const state = loadWhatsNewState(statePath);
  const seen = state.dismissedVersion ?? state.lastSeenVersion;
  if (seen === null) return true;
  return compareSemver(current, seen) > 0;
}

/** Version used as the exclusive lower bound for unseen notes. */
export function whatsNewFromVersion(statePath: unknown): string {
  const state = loadWhatsNewState(statePath);
  return state.dismissedVersion ?? state.lastSeenVersion ?? "0.0.0";
}

/** Return a fail-closed error when `statePath` is unsafe, otherwise `null`. */
export function whatsNewStatePathError(statePath: unknown): string | null {
  const safe = inspectSafeLocalPath(statePath, "state");
  return safe.ok ? null : safe.reason;
}

function safeStatePath(statePath: unknown): string | null {
  const safe = inspectSafeLocalPath(statePath, "state");
  return safe.ok ? safe.path : null;
}

function readStateFile(resolved: string): string | null {
  try {
    const stat = fs.lstatSync(resolved);
    if (!stat.isFile() || stat.size > MAX_STATE_BYTES) return null;
    return fs.readFileSync(resolved, "utf8");
  } catch {
    // intentional-fallback: missing or unreadable state is treated as unseen.
    return null;
  }
}

function parseState(raw: string): WhatsNewStateFile {
  try {
    const parsed = JSON.parse(raw) as { lastSeenVersion?: unknown; dismissedVersion?: unknown };
    return {
      lastSeenVersion: normalizeVersion(parsed.lastSeenVersion),
      dismissedVersion: normalizeVersion(parsed.dismissedVersion) ?? normalizeVersion(parsed.lastSeenVersion),
    };
  } catch {
    // intentional-fallback: malformed state is treated as unseen.
    return emptyWhatsNewState();
  }
}

function writeStateFile(resolved: string, version: string): boolean {
  const payload = JSON.stringify({ lastSeenVersion: version, dismissedVersion: version }, null, 2) + "\n";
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
