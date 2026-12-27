/**
 * Count TypeScript compiler errors per source file using the optional
 * `typescript` peer. Paths are normalized to POSIX relative form.
 *
 * @packageDocumentation
 */

import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import type * as TsApi from "typescript";
import { selectTypeScriptSourceFiles, toPosixRelPath } from "./sourceRoots.js";

/** Per-file TypeScript error counts keyed by POSIX relative path. */
export type TsErrorsByFile = Readonly<Record<string, number>>;

/** Measured TypeScript error snapshot for ratchet comparison. */
export interface TsErrorSnapshot {
  readonly available: boolean;
  readonly total: number;
  readonly byFile: TsErrorsByFile;
  readonly error?: string;
}

/** Options for measuring TypeScript errors in a repository. */
export interface MeasureTsErrorsOptions {
  readonly files: readonly string[];
  readonly sourceRoots: readonly string[];
  readonly tsconfigs: readonly string[];
  readonly includeRootFileProgram?: boolean;
  readonly tsModule?: typeof TsApi | null;
}

const GLOBAL_FILE_KEY = "(global)";

/** Measure TypeScript error counts for production sources under the configured roots. */
export function measureTsErrors(rootDir: string, options: MeasureTsErrorsOptions): TsErrorSnapshot {
  const ts = options.tsModule !== undefined ? options.tsModule : loadOptionalTypescript();
  if (ts === null) {
    return { available: false, total: 0, byFile: {}, error: "Optional peer dependency 'typescript' is not installed." };
  }
  const targets = new Set(selectTypeScriptSourceFiles(options.files, options.sourceRoots));
  if (targets.size === 0) return { available: true, total: 0, byFile: {} };
  try {
    return countProgramErrors(ts, rootDir, targets, options);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { available: false, total: 0, byFile: {}, error: message };
  }
}

/** Load the optional TypeScript compiler API, or null when it is absent. */
export function loadOptionalTypescript(): typeof TsApi | null {
  try {
    const req = createRequire(import.meta.url);
    return req("typescript") as typeof TsApi;
  } catch {
    // intentional-fallback: typescript is an optional peer dependency
    return null;
  }
}

function countProgramErrors(
  ts: typeof TsApi,
  rootDir: string,
  targets: ReadonlySet<string>,
  options: MeasureTsErrorsOptions,
): TsErrorSnapshot {
  const byFile = new Map<string, number>();
  const configs = options.tsconfigs.length > 0 ? options.tsconfigs : ["tsconfig.json"];
  for (const relConfig of configs) {
    mergeConfigErrors({ ts, rootDir, relConfig, targets, byFile });
  }
  if (options.includeRootFileProgram === true || missingAnyConfig(rootDir, configs)) {
    mergeFileListErrors(ts, rootDir, targets, byFile);
  }
  return snapshotFromCounts(byFile);
}

function missingAnyConfig(rootDir: string, configs: readonly string[]): boolean {
  return configs.some((rel) => !fs.existsSync(path.resolve(rootDir, rel)));
}

function mergeFileListErrors(
  ts: typeof TsApi,
  rootDir: string,
  targets: ReadonlySet<string>,
  byFile: Map<string, number>,
): void {
  const rootNames = [...targets].map((file) => path.resolve(rootDir, file));
  const program = ts.createProgram({ rootNames, options: fallbackCompilerOptions(ts) });
  const local = new Map<string, number>();
  for (const diag of [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()]) {
    if (diag.category !== ts.DiagnosticCategory.Error) continue;
    const key = diagnosticFileKey(rootDir, diag);
    if (!targets.has(key)) continue;
    local.set(key, (local.get(key) ?? 0) + 1);
  }
  mergeMaxCounts(byFile, local);
}

interface ConfigErrorMerge {
  readonly ts: typeof TsApi;
  readonly rootDir: string;
  readonly relConfig: string;
  readonly targets: ReadonlySet<string>;
  readonly byFile: Map<string, number>;
}

function mergeConfigErrors(input: ConfigErrorMerge): void {
  const program = createProgramForConfig(input.ts, input.rootDir, input.relConfig, input.targets);
  const diagnostics = [
    ...program.getSyntacticDiagnostics(),
    ...program.getSemanticDiagnostics(),
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
  ];
  const local = new Map<string, number>();
  for (const diag of diagnostics) {
    if (diag.category !== input.ts.DiagnosticCategory.Error) continue;
    const key = diagnosticFileKey(input.rootDir, diag);
    if (key !== GLOBAL_FILE_KEY && !input.targets.has(key)) continue;
    local.set(key, (local.get(key) ?? 0) + 1);
  }
  mergeMaxCounts(input.byFile, local);
}

function createProgramForConfig(
  ts: typeof TsApi,
  rootDir: string,
  relConfig: string,
  targets: ReadonlySet<string>,
): TsApi.Program {
  const absConfig = path.resolve(rootDir, relConfig);
  if (fs.existsSync(absConfig)) {
    const parsed = readTsconfig(ts, absConfig, rootDir);
    if (parsed !== null) {
      return ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
    }
  }
  const rootNames = [...targets].map((file) => path.resolve(rootDir, file));
  return ts.createProgram({ rootNames, options: fallbackCompilerOptions(ts) });
}

function readTsconfig(
  ts: typeof TsApi,
  absConfig: string,
  rootDir: string,
): TsApi.ParsedCommandLine | null {
  const readRes = ts.readConfigFile(absConfig, ts.sys.readFile);
  if (readRes.error !== undefined) return null;
  const parsed = ts.parseJsonConfigFileContent(readRes.config, ts.sys, rootDir);
  return { ...parsed, options: { ...parsed.options, noEmit: true, skipLibCheck: true } };
}

function fallbackCompilerOptions(ts: typeof TsApi): TsApi.CompilerOptions {
  return {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  };
}

function diagnosticFileKey(rootDir: string, diag: TsApi.Diagnostic): string {
  if (diag.file === undefined) return GLOBAL_FILE_KEY;
  const rel = path.relative(rootDir, diag.file.fileName);
  return toPosixRelPath(rel);
}

function mergeMaxCounts(target: Map<string, number>, incoming: Map<string, number>): void {
  for (const [file, count] of incoming) {
    target.set(file, Math.max(target.get(file) ?? 0, count));
  }
}

function snapshotFromCounts(byFile: Map<string, number>): TsErrorSnapshot {
  const cleaned: Record<string, number> = Object.create(null) as Record<string, number>;
  let total = 0;
  for (const file of [...byFile.keys()].sort()) {
    const count = byFile.get(file) ?? 0;
    if (count <= 0) continue;
    cleaned[file] = count;
    total += count;
  }
  return { available: true, total, byFile: cleaned };
}
