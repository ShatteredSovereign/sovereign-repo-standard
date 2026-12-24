/**
 * Configuration for the v0.4.0 quality wave (sovereign-standard.json "quality").
 *
 * @packageDocumentation
 */

import { readRepoFileBounded } from "../fsSafe.js";

/** Smallest configurable clone window, below which matches are noise. */
const MIN_CLONE_WINDOW_TOKENS = 20;

/** Resolved v0.4.0 quality-wave configuration. */
export interface QualityConfig {
  readonly cliFiles: readonly string[];
  readonly coreModules: readonly string[];
  readonly allowDeadExports: readonly string[];
  readonly disabled: readonly string[];
  readonly cloneWindowTokens: number;
  readonly maxRuntimeDependencies: number;
  readonly enforceCoreIoBoundary: boolean;
}

/** Sensible defaults that avoid false-positive noise on real repositories. */
export const DEFAULT_QUALITY_CONFIG: QualityConfig = {
  cliFiles: [],
  coreModules: [],
  allowDeadExports: [],
  disabled: [],
  cloneWindowTokens: 200,
  maxRuntimeDependencies: 10,
  enforceCoreIoBoundary: true,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((v): v is string => typeof v === "string" && v.length > 0);
}

function positiveInt(value: unknown, min: number): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) return undefined;
  return value;
}

function mergeQuality(base: QualityConfig, raw: Record<string, unknown>): QualityConfig {
  return {
    cliFiles: strings(raw.cliFiles) ?? base.cliFiles,
    coreModules: strings(raw.coreModules) ?? base.coreModules,
    allowDeadExports: strings(raw.allowDeadExports) ?? base.allowDeadExports,
    disabled: strings(raw.disabled) ?? base.disabled,
    cloneWindowTokens: positiveInt(raw.cloneWindowTokens, MIN_CLONE_WINDOW_TOKENS) ?? base.cloneWindowTokens,
    maxRuntimeDependencies: positiveInt(raw.maxRuntimeDependencies, 0) ?? base.maxRuntimeDependencies,
    enforceCoreIoBoundary:
      typeof raw.enforceCoreIoBoundary === "boolean" ? raw.enforceCoreIoBoundary : base.enforceCoreIoBoundary,
  };
}

/** Load the optional "quality" section of sovereign-standard.json. */
export function loadQualityConfig(rootDir: string, maxFileBytes: number): QualityConfig {
  const res = readRepoFileBounded(rootDir, "sovereign-standard.json", maxFileBytes);
  if (!res.exists || res.content === null) return DEFAULT_QUALITY_CONFIG;
  try {
    const parsed: unknown = JSON.parse(res.content);
    if (!isRecord(parsed) || !isRecord(parsed.quality)) return DEFAULT_QUALITY_CONFIG;
    return mergeQuality(DEFAULT_QUALITY_CONFIG, parsed.quality);
  } catch {
    return DEFAULT_QUALITY_CONFIG;
  }
}
