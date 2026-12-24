/**
 * Configuration loader for sovereign-standard.json and strict default thresholds.
 *
 * @packageDocumentation
 */

import { readRepoFileBounded } from "./fsSafe.js";
import type { ArchitectureThresholds, ThresholdPair } from "./types.js";

/** Default strict senior-engineer thresholds enforced by v0.2.0. */
export const DEFAULT_THRESHOLDS: ArchitectureThresholds = {
  fileLoc: { warn: 300, fail: 450 },
  functionLoc: { warn: 50, fail: 80 },
  params: { warn: 4, fail: 6 },
  nestingDepth: { warn: 3, fail: 4 },
  cyclomatic: { warn: 8, fail: 12 },
  cognitive: { warn: 8, fail: 12 },
  fanOut: { warn: 10, fail: 16 },
  perFileCoverage: { warn: 70, fail: 50 },
};

/** Config filename checked at the repository root. */
export const CONFIG_FILE_NAME = "sovereign-standard.json";

/**
 * Load optional sovereign-standard.json from rootDir and merge valid numeric overrides
 * with defaults and optional inline overrides.
 */
export function loadThresholds(
  rootDir: string,
  maxFileBytes: number,
  inlineOverrides?: Partial<ArchitectureThresholds>,
): ArchitectureThresholds {
  const fileOverrides = readConfigThresholds(rootDir, maxFileBytes);
  return mergeThresholds(mergeThresholds(DEFAULT_THRESHOLDS, fileOverrides), inlineOverrides);
}

function readConfigThresholds(
  rootDir: string,
  maxFileBytes: number,
): Partial<ArchitectureThresholds> | undefined {
  const readRes = readRepoFileBounded(rootDir, CONFIG_FILE_NAME, maxFileBytes);
  if (!readRes.exists || readRes.content === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(readRes.content);
    if (!isRecord(parsed)) return undefined;
    const raw = isRecord(parsed.thresholds) ? parsed.thresholds : parsed;
    return extractThresholdOverrides(raw);
  } catch {
    // Malformed sovereign-standard.json falls back cleanly to defaults.
    return undefined;
  }
}

function extractThresholdOverrides(raw: Record<string, unknown>): Partial<ArchitectureThresholds> {
  const keys: readonly (keyof ArchitectureThresholds)[] = [
    "fileLoc",
    "functionLoc",
    "params",
    "nestingDepth",
    "cyclomatic",
    "cognitive",
    "fanOut",
    "perFileCoverage",
  ];
  const out: Partial<Record<keyof ArchitectureThresholds, ThresholdPair>> = {};
  for (const key of keys) {
    const pair = parsePair(raw[key]);
    if (pair !== undefined) {
      out[key] = pair;
    }
  }
  return out;
}

function mergeThresholds(
  base: ArchitectureThresholds,
  overrides?: Partial<ArchitectureThresholds>,
): ArchitectureThresholds {
  if (overrides === undefined) return base;
  const merged: Record<string, ThresholdPair> = { ...base };
  for (const [key, val] of Object.entries(overrides)) {
    if (val !== undefined) merged[key] = val;
  }
  return merged as unknown as ArchitectureThresholds;
}

function parsePair(value: unknown): ThresholdPair | undefined {
  if (!isRecord(value)) return undefined;
  const warn = value.warn;
  const fail = value.fail;
  if (typeof warn !== "number" || typeof fail !== "number") return undefined;
  if (!Number.isFinite(warn) || !Number.isFinite(fail) || warn < 0 || fail < 0) return undefined;
  return { warn, fail };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
