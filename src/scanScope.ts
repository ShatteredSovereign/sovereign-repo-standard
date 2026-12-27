/**
 * Resolve configured source roots, extension roots, tsconfig paths, and extra
 * inputs from sovereign-standard.json plus CLI/library overrides.
 *
 * @packageDocumentation
 */

import {
  DEFAULT_SOURCE_ROOTS,
  isSafeRepoRelPath,
  normalizeRootList,
  toPosixRelPath,
} from "./sourceRoots.js";

/** TypeScript error ratchet comparison mode. */
export type TsErrorRatchetMode = "aggregate" | "per-file";

/** Partial scan-scope overrides accepted in config files or CLI flags. */
export interface ScanScopeOverrides {
  readonly roots?: readonly string[];
  readonly extensionRoots?: readonly string[];
  readonly tsconfig?: string;
  readonly tsconfigs?: readonly string[];
  readonly inputs?: readonly string[];
  readonly tsErrorMode?: TsErrorRatchetMode;
}

/** Resolved scan scope after merging defaults, file config, and overrides. */
export interface ResolvedScanScope {
  readonly roots: readonly string[];
  readonly sourceRoots: readonly string[];
  readonly extensionRoots: readonly string[];
  readonly tsconfigs: readonly string[];
  readonly inputs: readonly string[];
  readonly rootsExplicit: boolean;
  readonly tsconfigsExplicit: boolean;
  readonly inputsExplicit: boolean;
  readonly tsErrorMode: TsErrorRatchetMode | "unset";
}

const DEFAULT_TSCONFIG = "tsconfig.json";

/** Merge file-level and inline scan-scope overrides with backward-compatible defaults. */
export function resolveScanScope(
  fileScope: ScanScopeOverrides | undefined,
  inlineScope: ScanScopeOverrides | undefined,
): ResolvedScanScope {
  const rootsExplicit = hasRootOverride(fileScope) || hasRootOverride(inlineScope);
  const tsconfigsExplicit = hasTsconfigOverride(fileScope) || hasTsconfigOverride(inlineScope);
  const inputsExplicit = hasList(fileScope?.inputs) || hasList(inlineScope?.inputs);
  const roots = pickRoots(fileScope, inlineScope, rootsExplicit);
  const extensionRoots = pickExtensionRoots(fileScope, inlineScope);
  const sourceRoots = unionRoots(roots, extensionRoots, rootsExplicit);
  return {
    roots,
    sourceRoots,
    extensionRoots,
    tsconfigs: pickTsconfigs(fileScope, inlineScope, tsconfigsExplicit),
    inputs: pickInputs(fileScope, inlineScope),
    rootsExplicit,
    tsconfigsExplicit,
    inputsExplicit,
    tsErrorMode: pickTsErrorMode(fileScope, inlineScope),
  };
}

/** Collect unsafe configured paths so callers can fail closed. */
export function unsafeConfiguredPaths(scope: ResolvedScanScope): string[] {
  const paths = [...scope.sourceRoots, ...scope.tsconfigs, ...scope.inputs];
  return paths.filter((p) => !isSafeRepoRelPath(p));
}

function hasRootOverride(scope: ScanScopeOverrides | undefined): boolean {
  return hasList(scope?.roots) || hasList(scope?.extensionRoots);
}

function hasTsconfigOverride(scope: ScanScopeOverrides | undefined): boolean {
  return (scope?.tsconfig !== undefined && scope.tsconfig.length > 0) || hasList(scope?.tsconfigs);
}

function hasList(value: readonly string[] | undefined): boolean {
  return value !== undefined;
}

function pickRoots(
  fileScope: ScanScopeOverrides | undefined,
  inlineScope: ScanScopeOverrides | undefined,
  rootsExplicit: boolean,
): readonly string[] {
  if (inlineScope?.roots !== undefined) return normalizeRootList(inlineScope.roots);
  if (fileScope?.roots !== undefined) return normalizeRootList(fileScope.roots);
  return rootsExplicit ? [] : DEFAULT_SOURCE_ROOTS;
}

function pickExtensionRoots(
  fileScope: ScanScopeOverrides | undefined,
  inlineScope: ScanScopeOverrides | undefined,
): readonly string[] {
  if (inlineScope?.extensionRoots !== undefined) return normalizeRootList(inlineScope.extensionRoots);
  if (fileScope?.extensionRoots !== undefined) return normalizeRootList(fileScope.extensionRoots);
  return [];
}

function unionRoots(
  roots: readonly string[],
  extensionRoots: readonly string[],
  rootsExplicit: boolean,
): readonly string[] {
  if (!rootsExplicit) return DEFAULT_SOURCE_ROOTS;
  if (roots.length === 0 && extensionRoots.length === 0) return [];
  const base = roots.length > 0 ? roots : DEFAULT_SOURCE_ROOTS;
  return normalizeRootList([...base, ...extensionRoots]);
}

function pickTsconfigs(
  fileScope: ScanScopeOverrides | undefined,
  inlineScope: ScanScopeOverrides | undefined,
  explicit: boolean,
): readonly string[] {
  const inline = collectTsconfigs(inlineScope);
  if (inline.length > 0) return inline;
  const file = collectTsconfigs(fileScope);
  if (file.length > 0) return file;
  return explicit ? [] : [DEFAULT_TSCONFIG];
}

function collectTsconfigs(scope: ScanScopeOverrides | undefined): string[] {
  const values: string[] = [];
  if (scope?.tsconfig !== undefined && scope.tsconfig.length > 0) values.push(scope.tsconfig);
  if (scope?.tsconfigs !== undefined) values.push(...scope.tsconfigs);
  return normalizeRootList(values.map(toPosixRelPath));
}

function pickInputs(
  fileScope: ScanScopeOverrides | undefined,
  inlineScope: ScanScopeOverrides | undefined,
): readonly string[] {
  if (inlineScope?.inputs !== undefined) return normalizeRootList(inlineScope.inputs);
  if (fileScope?.inputs !== undefined) return normalizeRootList(fileScope.inputs);
  return [];
}

function pickTsErrorMode(
  fileScope: ScanScopeOverrides | undefined,
  inlineScope: ScanScopeOverrides | undefined,
): TsErrorRatchetMode | "unset" {
  if (inlineScope?.tsErrorMode !== undefined) return inlineScope.tsErrorMode;
  if (fileScope?.tsErrorMode !== undefined) return fileScope.tsErrorMode;
  return "unset";
}
