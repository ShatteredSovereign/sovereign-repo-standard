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

/** Options for checkForUpdate: injectable fetch implementation, timeout, and registry URL override. */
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
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function parseSemverParts(raw: string): number[] {
  const core = raw.replace(/^v/, "").split("-")[0] ?? "";
  return core.split(".").map((n) => Number.parseInt(n, 10) || 0);
}


/**
 * Query the npm registry for the latest published version of the package.
 */
export async function checkForUpdate(options: CheckUpdateOptions): Promise<CheckUpdateResult> {
  const packageName = options.packageName ?? "sovereign-repo-standard";
  const registryUrl = `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`;
  const fetcher: FetchLike = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
  try {
    const res = await fetcher(registryUrl, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!res.ok) {
      return updateError(packageName, options.currentVersion, registryUrl, `Registry returned HTTP ${String(res.status)}`);
    }
    return parseRegistryVersion(await res.json(), packageName, options.currentVersion, registryUrl);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Network request failed";
    return updateError(packageName, options.currentVersion, registryUrl, msg);
  } finally {
    clearTimeout(timer);
  }
}

function parseRegistryVersion(
  data: unknown,
  packageName: string,
  currentVersion: string,
  registryUrl: string,
): CheckUpdateResult {
  const isObj = typeof data === "object" && data !== null;
  const latest = isObj && "version" in data && typeof data.version === "string" ? data.version : null;
  if (latest === null) {
    return updateError(packageName, currentVersion, registryUrl, "Registry response did not include a valid version field");
  }
  return {
    packageName,
    currentVersion,
    latestVersion: latest,
    updateAvailable: compareSemver(latest, currentVersion) > 0,
    registryUrl,
  };
}

function updateError(
  packageName: string,
  currentVersion: string,
  registryUrl: string,
  error: string,
): CheckUpdateResult {
  return { packageName, currentVersion, latestVersion: null, updateAvailable: false, registryUrl, error };
}
