/**
 * Configuration loader for sovereign-standard.json and strict default thresholds.
 *
 * @packageDocumentation
 */

import { readRepoFileBounded } from "./fsSafe.js";
import type { ScanScopeOverrides, TsErrorRatchetMode } from "./scanScope.js";
import type {
  ArchitectureThresholds,
  DesignConfig,
  SecurityConfig,
  StandardConfig,
  ThresholdPair,
} from "./types.js";

/** Default strict senior-engineer thresholds enforced by v0.2.0+. */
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

/** Default Ousterhout deep-module and anti-slop design thresholds. */
export const DEFAULT_DESIGN_CONFIG: DesignConfig = {
  minMicroFileLoc: 15,
  maxMicroFiles: { warn: 0, fail: 2 },
  shallowExportRatio: 0.35,
  maxShallowModules: { warn: 0, fail: 2 },
  maxPassthroughWrappers: { warn: 0, fail: 2 },
  minModulesForArchitectureDoc: 6,
};

/** Default zero-LLM security, prompt-injection, and sabotage policy. */
export const DEFAULT_SECURITY_CONFIG: SecurityConfig = {
  allowChildProcess: false,
  ignorePaths: [],
  ignorePromptInjectionPaths: [],
  maxEntropyBlobChars: 160,
  promptInjectionThreshold: 4,
};

/** Resolved standard configuration after merging defaults, file config, and inline overrides. */
export interface ResolvedStandardConfig {
  readonly thresholds: ArchitectureThresholds;
  readonly design: DesignConfig;
  readonly security: SecurityConfig;
  readonly scanScope: ScanScopeOverrides;
}

/** Config filename checked at the repository root. */
export const CONFIG_FILE_NAME = "sovereign-standard.json";

/** Load optional sovereign-standard.json and merge thresholds, design, and security policies. */
export function loadStandardConfig(
  rootDir: string,
  maxFileBytes: number,
  inlineOverrides?: StandardConfig,
): ResolvedStandardConfig {
  const fileConfig = readRawStandardConfig(rootDir, maxFileBytes);
  const thresholds = mergeThresholds(
    mergeThresholds(DEFAULT_THRESHOLDS, fileConfig?.thresholds),
    inlineOverrides?.thresholds,
  );
  const design = mergeDesignConfig(
    mergeDesignConfig(DEFAULT_DESIGN_CONFIG, fileConfig?.design),
    inlineOverrides?.design,
  );
  const security = mergeSecurityConfig(
    mergeSecurityConfig(DEFAULT_SECURITY_CONFIG, fileConfig?.security),
    inlineOverrides?.security,
  );
  return { thresholds, design, security, scanScope: extractScanScope(fileConfig) };
}

/**
 * Load optional sovereign-standard.json from rootDir and merge valid numeric overrides
 * with defaults and optional inline overrides.
 */
export function loadThresholds(
  rootDir: string,
  maxFileBytes: number,
  inlineOverrides?: Partial<ArchitectureThresholds>,
): ArchitectureThresholds {
  const fileConfig = readRawStandardConfig(rootDir, maxFileBytes);
  return mergeThresholds(
    mergeThresholds(DEFAULT_THRESHOLDS, fileConfig?.thresholds),
    inlineOverrides,
  );
}

function readRawStandardConfig(
  rootDir: string,
  maxFileBytes: number,
): StandardConfig | undefined {
  const readRes = readRepoFileBounded(rootDir, CONFIG_FILE_NAME, maxFileBytes);
  if (!readRes.exists || readRes.content === null) return undefined;
  return parseStandardConfigJson(readRes.content);
}

function parseStandardConfigJson(content: string): StandardConfig | undefined {
  try {
    const parsed: unknown = JSON.parse(content);
    return isRecord(parsed) ? buildStandardConfig(parsed) : undefined;
  } catch {
    // Malformed sovereign-standard.json falls back cleanly to defaults.
    return undefined;
  }
}

function buildStandardConfig(parsed: Record<string, unknown>): StandardConfig {
  const rawThresholds = isRecord(parsed.thresholds) ? parsed.thresholds : parsed;
  const design = isRecord(parsed.design) ? extractDesignOverrides(parsed.design) : undefined;
  const security = isRecord(parsed.security) ? extractSecurityOverrides(parsed.security) : undefined;
  return {
    thresholds: extractThresholdOverrides(rawThresholds),
    ...(design !== undefined ? { design } : {}),
    ...(security !== undefined ? { security } : {}),
    ...extractScanConfigFields(parsed),
  };
}

function extractScanConfigFields(parsed: Record<string, unknown>): Partial<StandardConfig> {
  return {
    ...optionalListField("roots", parseStringArrayAllowEmpty(parsed.roots)),
    ...optionalListField("extensionRoots", parseStringArrayAllowEmpty(parsed.extensionRoots)),
    ...optionalListField("tsconfigs", parseStringArrayAllowEmpty(parsed.tsconfigs)),
    ...optionalListField("inputs", parseStringArrayAllowEmpty(parsed.inputs)),
    ...optionalTsconfigField(parsed.tsconfig),
    ...optionalRatchetField(parsed.ratchet),
  };
}

function optionalListField(
  key: "roots" | "extensionRoots" | "tsconfigs" | "inputs",
  value: readonly string[] | undefined,
): Partial<StandardConfig> {
  return value !== undefined ? { [key]: value } : {};
}

function optionalTsconfigField(value: unknown): Partial<StandardConfig> {
  return typeof value === "string" && value.length > 0 ? { tsconfig: value } : {};
}

function optionalRatchetField(value: unknown): Partial<StandardConfig> {
  if (!isRecord(value)) return {};
  const ratchet = extractRatchetOverrides(value);
  return ratchet !== undefined ? { ratchet } : {};
}

function extractScanScope(fileConfig: StandardConfig | undefined): ScanScopeOverrides {
  if (fileConfig === undefined) return {};
  return {
    ...(fileConfig.roots !== undefined ? { roots: fileConfig.roots } : {}),
    ...(fileConfig.extensionRoots !== undefined ? { extensionRoots: fileConfig.extensionRoots } : {}),
    ...(fileConfig.tsconfig !== undefined ? { tsconfig: fileConfig.tsconfig } : {}),
    ...(fileConfig.tsconfigs !== undefined ? { tsconfigs: fileConfig.tsconfigs } : {}),
    ...(fileConfig.inputs !== undefined ? { inputs: fileConfig.inputs } : {}),
    ...(fileConfig.ratchet?.tsErrors !== undefined ? { tsErrorMode: fileConfig.ratchet.tsErrors } : {}),
  };
}

function extractRatchetOverrides(
  raw: Record<string, unknown>,
): { readonly tsErrors?: TsErrorRatchetMode } | undefined {
  const mode = raw.tsErrors;
  if (mode === "aggregate" || mode === "per-file") return { tsErrors: mode };
  return undefined;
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
    if (pair !== undefined) out[key] = pair;
  }
  return out;
}

function extractDesignOverrides(raw: Record<string, unknown>): Partial<DesignConfig> {
  const out: Record<string, unknown> = {};
  const numKeys = ["minMicroFileLoc", "shallowExportRatio", "minModulesForArchitectureDoc"] as const;
  for (const k of numKeys) {
    const v = parsePositiveNumber(raw[k]);
    if (v !== undefined) out[k] = v;
  }
  const pairKeys = ["maxMicroFiles", "maxShallowModules", "maxPassthroughWrappers"] as const;
  for (const k of pairKeys) {
    const pair = parsePair(raw[k]);
    if (pair !== undefined) out[k] = pair;
  }
  return out as Partial<DesignConfig>;
}

function extractSecurityOverrides(raw: Record<string, unknown>): Partial<SecurityConfig> {
  const out: Record<string, unknown> = {};
  const allowCp = parseAllowChildProcess(raw.allowChildProcess);
  if (allowCp !== undefined) out.allowChildProcess = allowCp;
  const ignorePaths = parseStringArray(raw.ignorePaths);
  if (ignorePaths !== undefined) out.ignorePaths = ignorePaths;
  const ignorePi = parseStringArray(raw.ignorePromptInjectionPaths);
  if (ignorePi !== undefined) out.ignorePromptInjectionPaths = ignorePi;
  const blobChars = parsePositiveNumber(raw.maxEntropyBlobChars);
  if (blobChars !== undefined) out.maxEntropyBlobChars = blobChars;
  const threshold = parsePositiveNumber(raw.promptInjectionThreshold);
  if (threshold !== undefined) out.promptInjectionThreshold = threshold;
  return out as Partial<SecurityConfig>;
}

function mergeThresholds(
  base: ArchitectureThresholds,
  overrides?: Partial<ArchitectureThresholds>,
): ArchitectureThresholds {
  if (overrides === undefined) return base;
  return {
    fileLoc: pickPair(overrides.fileLoc, base.fileLoc),
    functionLoc: pickPair(overrides.functionLoc, base.functionLoc),
    params: pickPair(overrides.params, base.params),
    nestingDepth: pickPair(overrides.nestingDepth, base.nestingDepth),
    cyclomatic: pickPair(overrides.cyclomatic, base.cyclomatic),
    cognitive: pickPair(overrides.cognitive, base.cognitive),
    fanOut: pickPair(overrides.fanOut, base.fanOut),
    perFileCoverage: pickPair(overrides.perFileCoverage, base.perFileCoverage),
  };
}

function pickPair(override: ThresholdPair | undefined, base: ThresholdPair): ThresholdPair {
  return parsePair(override) ?? base;
}

function pickNonNegative(override: number | undefined, base: number): number {
  return parsePositiveNumber(override) ?? base;
}

function mergeDesignConfig(base: DesignConfig, overrides?: Partial<DesignConfig>): DesignConfig {
  if (overrides === undefined) return base;
  return {
    minMicroFileLoc: pickNonNegative(overrides.minMicroFileLoc, base.minMicroFileLoc),
    maxMicroFiles: pickPair(overrides.maxMicroFiles, base.maxMicroFiles),
    shallowExportRatio: pickNonNegative(overrides.shallowExportRatio, base.shallowExportRatio),
    maxShallowModules: pickPair(overrides.maxShallowModules, base.maxShallowModules),
    maxPassthroughWrappers: pickPair(overrides.maxPassthroughWrappers, base.maxPassthroughWrappers),
    minModulesForArchitectureDoc: pickNonNegative(
      overrides.minModulesForArchitectureDoc,
      base.minModulesForArchitectureDoc,
    ),
  };
}

function mergeSecurityConfig(
  base: SecurityConfig,
  overrides?: Partial<SecurityConfig>,
): SecurityConfig {
  if (overrides === undefined) return base;
  return {
    allowChildProcess: overrides.allowChildProcess ?? base.allowChildProcess,
    ignorePaths: overrides.ignorePaths ?? base.ignorePaths,
    ignorePromptInjectionPaths:
      overrides.ignorePromptInjectionPaths ?? base.ignorePromptInjectionPaths,
    maxEntropyBlobChars: pickNonNegative(overrides.maxEntropyBlobChars, base.maxEntropyBlobChars),
    promptInjectionThreshold: pickNonNegative(
      overrides.promptInjectionThreshold,
      base.promptInjectionThreshold,
    ),
  };
}

function parseAllowChildProcess(value: unknown): boolean | readonly string[] | undefined {
  if (typeof value === "boolean") return value;
  return parseStringArray(value);
}

function parseStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const valid = value.filter((item): item is string => typeof item === "string" && item.length > 0);
  return valid;
}

function parseStringArrayAllowEmpty(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

function parsePositiveNumber(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return value;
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
