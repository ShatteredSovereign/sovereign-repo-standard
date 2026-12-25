/**
 * Deterministic architecture, god-object, complexity, import-cycle, coupling,
 * and layer-boundary checks over src/.
 *
 * @packageDocumentation
 */

import { analyzeImportGraph, extractRelativeImports } from "../analyzer/importGraph.js";
import { loadTsconfigPaths } from "../analyzer/tsconfigPaths.js";
import type { TsconfigPathConfig } from "../analyzer/tsconfigPaths.js";
import { analyzeTsFile } from "../analyzer/tsMetrics.js";
import type { AnalyzedFile } from "../analyzer/tsMetrics.js";
import { readRepoFileBounded } from "../fsSafe.js";
import type {
  ArchitectureSummary,
  ArchitectureThresholds,
  CheckResult,
  FileMetricSummary,
  FunctionMetric,
  StageScanAccounting,
  ThresholdPair,
} from "../types.js";
import { buildArchitectureSummary, emptyArchitectureSummary } from "./architectureSummary.js";
import type { CheckContext } from "./docs.js";

/** Result of running architecture analysis and checks over src/. */
export interface ArchitectureCheckOutput {
  readonly checks: CheckResult[];
  readonly files: readonly FileMetricSummary[];
  readonly analyzed: readonly AnalyzedFile[];
  readonly summary: ArchitectureSummary;
  readonly accounting: StageScanAccounting;
}

const SRC_CODE_RE = /^src\/.*\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const DTS_RE = /\.d\.[cm]?ts$/;
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const CLI_FILE_RE = /(?:^|\/)(?:cli|bin)\.[cm]?[jt]sx?$/;

/** Analyze src/ files and emit all deterministic architecture & complexity checks. */
export function runArchitectureChecks(
  ctx: CheckContext,
  thresholds: ArchitectureThresholds,
): ArchitectureCheckOutput {
  const srcFiles = ctx.files.filter((f) => SRC_CODE_RE.test(f) && !DTS_RE.test(f) && !TEST_FILE_RE.test(f)).sort();
  if (srcFiles.length === 0) {
    return {
      checks: buildSkippedChecks(),
      files: [],
      analyzed: [],
      summary: emptyArchitectureSummary(),
      accounting: { candidates: 0, checked: 0, unreadable: [], truncated: [] },
    };
  }

  const tsconfigPaths = loadTsconfigPaths(ctx.rootDir, ctx.maxFileBytes);
  const parsed = analyzeSourceFiles(ctx, srcFiles, tsconfigPaths);
  const graph = analyzeImportGraph(
    parsed.analyzed.map((a) => a.file),
    parsed.rawImports,
    tsconfigPaths,
  );
  const files = parsed.analyzed.map((a) => ({
    ...a,
    fanOut: graph.fanOutByFile.get(a.file) ?? 0,
  }));
  const summary = buildArchitectureSummary(files, graph.cycles);
  const checks = evaluateArchitectureChecks(files, summary, graph, thresholds);
  return { checks, files, analyzed: parsed.analyzedFiles, summary, accounting: parsed.accounting };
}

function analyzeSourceFiles(
  ctx: CheckContext,
  srcFiles: readonly string[],
  tsconfigPaths: TsconfigPathConfig | null,
): {
  readonly rawImports: Map<string, readonly string[]>;
  readonly analyzedFiles: AnalyzedFile[];
  readonly analyzed: FileMetricSummary[];
  readonly accounting: StageScanAccounting;
} {
  const rawImports = new Map<string, readonly string[]>();
  const analyzedFiles: AnalyzedFile[] = [];
  const analyzed: FileMetricSummary[] = [];
  const unreadable: string[] = [];
  const truncated: string[] = [];
  for (const file of srcFiles) {
    const readRes = readRepoFileBounded(ctx.rootDir, file, ctx.maxFileBytes);
    if (!readRes.exists || readRes.content === null) {
      unreadable.push(file);
      continue;
    }
    if (readRes.truncated) truncated.push(file);
    const out = analyzeTsFile(file, readRes.content);
    rawImports.set(file, extractRelativeImports(out.tokens, tsconfigPaths));
    analyzedFiles.push(out);
    analyzed.push(out.summary);
  }
  const accounting: StageScanAccounting = {
    candidates: srcFiles.length,
    checked: analyzed.length,
    unreadable,
    truncated,
  };
  return { rawImports, analyzedFiles, analyzed, accounting };
}

function evaluateArchitectureChecks(
  files: readonly FileMetricSummary[],
  summary: ArchitectureSummary,
  graph: ReturnType<typeof analyzeImportGraph>,
  thresholds: ArchitectureThresholds,
): CheckResult[] {
  const allFns = files.flatMap((f) => f.functions);
  const checks: CheckResult[] = [
    checkFileLoc(files, thresholds.fileLoc),
    checkFnMetric(allFns, {
      id: "architecture.function-loc",
      label: "Function LOC",
      unit: "lines",
      pick: (fn) => fn.loc,
      limit: thresholds.functionLoc,
      remediation: "Split long functions into cohesive, single-responsibility helpers.",
    }),
    checkFnMetric(allFns, {
      id: "architecture.param-count",
      label: "Function parameters",
      unit: "params",
      pick: (fn) => fn.params,
      limit: thresholds.params,
      remediation: "Group related parameters into a typed options or context object.",
    }),
    checkFnMetric(allFns, {
      id: "architecture.nesting-depth",
      label: "Max nesting depth",
      unit: "levels",
      pick: (fn) => fn.maxNesting,
      limit: thresholds.nestingDepth,
      remediation: "Flatten nested blocks with guard clauses, early returns, or helper functions.",
    }),
    checkFnMetric(allFns, {
      id: "architecture.cyclomatic-complexity",
      label: "Cyclomatic complexity",
      unit: "",
      pick: (fn) => fn.cyclomatic,
      limit: thresholds.cyclomatic,
      remediation: "Reduce branch density with lookup tables, polymorphism, or smaller helpers.",
    }),
    checkCognitive(allFns, summary, thresholds.cognitive),
    checkCircularImports(graph.cycles),
    checkCoupling(files, thresholds.fanOut),
    checkLayerBoundaries(files, graph.layerViolations),
  ];
  return checks;
}

function checkFileLoc(files: readonly FileMetricSummary[], limit: ThresholdPair): CheckResult {
  const worst = findMaxBy(files, (f) => f.codeLines);
  const val = worst?.codeLines ?? 0;
  const status = classifyMax(val, limit);
  const loc = worst?.file ?? "src/";
  return buildMetricResult({ id: "architecture.file-loc", status, message: `Max file LOC is ${String(val)} (${loc}; warn > ${String(limit.warn)}, fail > ${String(limit.fail)}).`, filePath: loc, remediation: "Decompose large files into focused modules with narrow interfaces." });
}

interface FnMetricSpec {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly pick: (fn: FunctionMetric) => number;
  readonly limit: ThresholdPair;
  readonly remediation: string;
}

function checkFnMetric(fns: readonly FunctionMetric[], spec: FnMetricSpec): CheckResult {
  const worst = findMaxBy(fns, spec.pick);
  const val = worst !== undefined ? spec.pick(worst) : 0;
  const status = classifyMax(val, spec.limit);
  const suffix = spec.unit ? ` ${spec.unit}` : "";
  const where = worst !== undefined ? `${worst.file}:${String(worst.line)} ${worst.name}` : "src/";
  return buildMetricResult({ id: spec.id, status, message: `${spec.label} max is ${String(val)}${suffix} (${where}; warn > ${String(spec.limit.warn)}, fail > ${String(spec.limit.fail)}).`, ...(worst?.file !== undefined ? { filePath: worst.file } : {}), remediation: spec.remediation });
}

function checkCognitive(
  fns: readonly FunctionMetric[],
  summary: ArchitectureSummary,
  limit: ThresholdPair,
): CheckResult {
  const worst = findMaxBy(fns, (fn) => fn.cognitive);
  const val = worst?.cognitive ?? 0;
  const status = classifyMax(val, limit);
  const where = worst !== undefined ? `${worst.file}:${String(worst.line)} ${worst.name}` : "src/";
  const topFile = summary.fileHotspots[0];
  const fileNote =
    topFile !== undefined
      ? ` Top file aggregate: ${topFile.file} (${String(topFile.fileCognitive)}).`
      : "";
  return buildMetricResult({ id: "architecture.cognitive-complexity", status, message: `Cognitive complexity max is ${String(val)} (${where}; warn > ${String(limit.warn)}, fail > ${String(limit.fail)}).${fileNote}`, ...(worst?.file !== undefined ? { filePath: worst.file } : {}), remediation: "Reduce nesting-weighted branching with early returns, table dispatch, and small helpers." });
}

function checkCircularImports(cycles: readonly (readonly string[])[]): CheckResult {
  if (cycles.length === 0) {
    return {
      id: "architecture.circular-imports",
      category: "architecture",
      status: "pass",
      severity: "info",
      message: "No circular local imports detected in src/.",
    };
  }
  const sample = cycles[0]?.join(" -> ") ?? "";
  return {
    id: "architecture.circular-imports",
    category: "architecture",
    status: "fail",
    severity: "error",
    message: `Detected ${String(cycles.length)} circular import cycle(s): ${sample}.`,
    remediation: "Break import cycles by extracting shared types/helpers into a lower-layer module.",
  };
}

const BARREL_FILE_RE = /(?:^|\/)index\.[cm]?[jt]sx?$/;

function checkCoupling(files: readonly FileMetricSummary[], limit: ThresholdPair): CheckResult {
  const nonBarrels = files.filter((f) => !(BARREL_FILE_RE.test(f.file) && f.functions.length === 0));
  const worst = findMaxBy(nonBarrels, (f) => f.fanOut);
  const val = worst?.fanOut ?? 0;
  const status = classifyMax(val, limit);
  const loc = worst?.file ?? "src/";
  return buildMetricResult({ id: "architecture.module-coupling", status, message: `Max module fan-out is ${String(val)} local import(s) (${loc}; warn > ${String(limit.warn)}, fail > ${String(limit.fail)}).`, filePath: loc, remediation: "Reduce module fan-out by introducing a cohesive facade or splitting responsibilities." });
}

function checkLayerBoundaries(
  files: readonly FileMetricSummary[],
  importViolations: readonly { readonly file: string; readonly target: string }[],
): CheckResult {
  const exitViolations: string[] = [];
  for (const f of files) {
    if (CLI_FILE_RE.test(f.file)) continue;
    for (const line of f.processExitLines) {
      exitViolations.push(`${f.file}:${String(line)} calls process.exit()`);
    }
  }
  const cliImports = importViolations.map((v) => `${v.file} imports ${v.target}`);
  const all = [...cliImports, ...exitViolations];
  if (all.length === 0) {
    return {
      id: "architecture.layer-boundaries",
      category: "architecture",
      status: "pass",
      severity: "info",
      message: "Library modules obey layer boundaries (no CLI/bin imports or process.exit calls).",
    };
  }
  return {
    id: "architecture.layer-boundaries",
    category: "architecture",
    status: "fail",
    severity: "error",
    message: `Layer boundary violations (${String(all.length)}): ${all.slice(0, 3).join("; ")}.`,
    remediation: "Keep CLI imports and process.exit() strictly inside src/bin.ts or src/cli.ts.",
  };
}

function buildSkippedChecks(): CheckResult[] {
  const ids = [
    "architecture.file-loc",
    "architecture.function-loc",
    "architecture.param-count",
    "architecture.nesting-depth",
    "architecture.cyclomatic-complexity",
    "architecture.cognitive-complexity",
    "architecture.circular-imports",
    "architecture.module-coupling",
    "architecture.layer-boundaries",
  ];
  return ids.map((id) => ({
    id,
    category: "architecture",
    status: "skip",
    severity: "info",
    message: "No TS/JS source files found under src/.",
  }));
}

interface MetricResultInput {
  readonly id: string;
  readonly status: "pass" | "warn" | "fail";
  readonly message: string;
  readonly filePath?: string;
  readonly remediation: string;
}

function buildMetricResult(input: MetricResultInput): CheckResult {
  const severity = input.status === "fail" ? "error" : input.status === "warn" ? "warn" : "info";
  return {
    id: input.id,
    category: "architecture",
    status: input.status,
    severity,
    message: input.message,
    ...(input.filePath !== undefined ? { path: input.filePath } : {}),
    ...(input.status !== "pass" ? { remediation: input.remediation } : {}),
  };
}

function classifyMax(value: number, limit: ThresholdPair): "pass" | "warn" | "fail" {
  if (value > limit.fail) return "fail";
  if (value > limit.warn) return "warn";
  return "pass";
}

function findMaxBy<T>(items: readonly T[], pick: (item: T) => number): T | undefined {
  let best: T | undefined;
  let bestVal = -1;
  for (const item of items) {
    const val = pick(item);
    if (val > bestVal) {
      bestVal = val;
      best = item;
    }
  }
  return best;
}

