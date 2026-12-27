/**
 * Audit helpers for configured scan scope, coverage errors, and TypeScript
 * error ratchet evaluation. Keeps the orchestrator import fan-out bounded.
 *
 * @packageDocumentation
 */

import { evaluateConfiguredInputs } from "./checks/configuredInputs.js";
import { readRatchetBaseline } from "./ratchet.js";
import { resolveScanScope } from "./scanScope.js";
import type { ResolvedScanScope, ScanScopeOverrides } from "./scanScope.js";
import { measureTsErrors } from "./tsErrorScan.js";
import type { TsErrorSnapshot } from "./tsErrorScan.js";
import { evaluateTsErrorRatchet } from "./tsErrorRatchet.js";
import type { AuditOptions, CheckResult } from "./types.js";

export type { TsErrorSnapshot };

/** Resolve file config plus CLI/library scan-scope overrides. */
export function resolveAuditScanScope(
  fileScope: ScanScopeOverrides,
  options: AuditOptions,
): ResolvedScanScope {
  return resolveScanScope(fileScope, inlineScanScope(options));
}

/** Build a check context that carries resolved source roots and tsconfig path. */
export function buildScopedCheckContext(
  rootDir: string,
  maxFileBytes: number,
  files: readonly string[],
  scope: ResolvedScanScope,
): {
  readonly rootDir: string;
  readonly maxFileBytes: number;
  readonly files: readonly string[];
  readonly sourceRoots: readonly string[];
  readonly tsconfigPath: string;
} {
  return {
    rootDir,
    maxFileBytes,
    files,
    sourceRoots: scope.sourceRoots,
    tsconfigPath: scope.tsconfigs[0] ?? "tsconfig.json",
  };
}

/** Inputs for TypeScript error measurement during an audit. */
interface MeasureAuditTsErrorsInput {
  readonly rootDir: string;
  readonly files: readonly string[];
  readonly scope: ResolvedScanScope;
  readonly options: AuditOptions;
  readonly maxFileBytes: number;
}

/** Measure TypeScript errors for the current audit scan scope. */
export function measureAuditTsErrors(input: MeasureAuditTsErrorsInput): TsErrorSnapshot {
  if (!shouldMeasureTsErrors(input)) {
    return { available: true, total: 0, byFile: {} };
  }
  return measureTsErrors(input.rootDir, {
    files: input.files,
    sourceRoots: input.scope.sourceRoots,
    tsconfigs: input.scope.tsconfigs,
    includeRootFileProgram: input.scope.rootsExplicit,
    ...(input.options.tsModule !== undefined ? { tsModule: input.options.tsModule as never } : {}),
  });
}

function shouldMeasureTsErrors(input: MeasureAuditTsErrorsInput): boolean {
  if (input.options.measureTsErrors === true) return true;
  const baseline = readRatchetBaseline(input.rootDir, input.maxFileBytes);
  if (baseline === null) return false;
  return baseline.tsErrorCount !== undefined || baseline.tsErrorsByFile !== undefined;
}

/** Inputs for configured-input coverage and TypeScript error ratchet checks. */
export interface ScanRatchetInput {
  readonly rootDir: string;
  readonly files: readonly string[];
  readonly scope: ResolvedScanScope;
  readonly maxFileBytes: number;
  readonly tsErrors: TsErrorSnapshot;
}

/** Evaluate configured-input coverage and the TypeScript error ratchet. */
export function evaluateScanAndTsRatchet(input: ScanRatchetInput): CheckResult[] {
  return [
    evaluateConfiguredInputs(input.rootDir, input.files, input.scope),
    evaluateAuditTsRatchet(input.rootDir, input.maxFileBytes, input.tsErrors),
  ];
}

function inlineScanScope(options: AuditOptions): ScanScopeOverrides {
  return {
    ...(options.roots !== undefined ? { roots: options.roots } : {}),
    ...(options.extensionRoots !== undefined ? { extensionRoots: options.extensionRoots } : {}),
    ...(options.tsconfig !== undefined ? { tsconfig: options.tsconfig } : {}),
    ...(options.tsconfigs !== undefined ? { tsconfigs: options.tsconfigs } : {}),
    ...(options.inputs !== undefined ? { inputs: options.inputs } : {}),
    ...(options.tsErrorMode !== undefined ? { tsErrorMode: options.tsErrorMode } : {}),
  };
}

function evaluateAuditTsRatchet(
  rootDir: string,
  maxFileBytes: number,
  tsErrors: TsErrorSnapshot,
): CheckResult {
  const baseline = readRatchetBaseline(rootDir, maxFileBytes);
  if (baseline === null) {
    return {
      id: "ratchet.ts-errors",
      category: "ratchet",
      status: "skip",
      severity: "info",
      message: "No .sovereign-ratchet.json baseline present (run ratchet init to lock TypeScript error counts).",
    };
  }
  return evaluateTsErrorRatchet(baseline, tsErrors);
}
