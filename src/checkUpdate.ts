/**
 * Explicit, manual-only npm update check. Never runs automatically, never
 * phones home on startup or during audits.
 *
 * @packageDocumentation
 */

import type { CheckUpdateResult } from "./types.js";

/** Minimal fetch interface for injectable testing. */
export interface FetchLike {
  (url: string, init?: { readonly signal?: AbortSignal; readonly headers?: Record<string, string> }): Promise<{
    readonly ok: boolean;
    readonly status: number;
    json(): Promise<unknown>;
  }>;
}

/** Options for checkForUpdate. */
export interface CheckUpdateOptions {
  readonly packageName?: string;
  readonly currentVersion: string;
  readonly timeoutMs?: number;
  readonly fetchFn?: FetchLike;
}

/**
 * Compare two semver strings (major.minor.patch, ignoring pre-release if equal core).
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemverCore(a);
  const pb = parseSemverCore(b);
  if (pa === null || pb === null) {
    return 0;
  }
  for (let i = 0; i < 3; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function parseSemverCore(version: string): readonly [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Query the npm registry for the latest published version of the package.
 */
export async function checkForUpdate(options: CheckUpdateOptions): Promise<CheckUpdateResult> {
  const packageName = options.packageName ?? "sovereign-repo-standard";
  const registryUrl = `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`;
  const timeoutMs = options.timeoutMs ?? 5000;
  const fetcher: FetchLike = options.fetchFn ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetcher(registryUrl, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      return {
        packageName,
        currentVersion: options.currentVersion,
        latestVersion: null,
        updateAvailable: false,
        registryUrl,
        error: `Registry returned HTTP ${String(res.status)}`,
      };
    }
    const data: unknown = await res.json();
    const latest =
      typeof data === "object" && data !== null && "version" in data && typeof data.version === "string"
        ? data.version
        : null;
    if (latest === null) {
      return {
        packageName,
        currentVersion: options.currentVersion,
        latestVersion: null,
        updateAvailable: false,
        registryUrl,
        error: "Registry response did not include a valid version field",
      };
    }
    return {
      packageName,
      currentVersion: options.currentVersion,
      latestVersion: latest,
      updateAvailable: compareSemver(latest, options.currentVersion) > 0,
      registryUrl,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Network request failed";
    return {
      packageName,
      currentVersion: options.currentVersion,
      latestVersion: null,
      updateAvailable: false,
      registryUrl,
      error: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}
