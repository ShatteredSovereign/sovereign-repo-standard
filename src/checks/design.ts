/**
 * Ousterhout deep-module and anti-slop repository design checks.
 *
 * Enforces shallow-module limits, pass-through wrapper detection, micro-file
 * sprawl limits, public-API leakage detection, and ARCHITECTURE.md presence.
 *
 * @packageDocumentation
 */

import { analyzeDesignFile } from "../analyzer/designScan.js";
import type { ApiLeakageIssue, DesignFileSummary, PassthroughWrapper } from "../analyzer/designScan.js";
import type { AnalyzedFile } from "../analyzer/tsMetrics.js";
import { readRepoFileBounded } from "../fsSafe.js";
import { rootsOrDefault } from "../sourceRoots.js";
import type { CheckResult, DesignConfig, ThresholdPair } from "../types.js";
import type { CheckContext } from "./docs.js";

/** Minimum trimmed length for an architecture document to count as present. */
const MIN_ARCHITECTURE_DOC_CHARS = 200;

/** Run all deterministic Ousterhout design and anti-slop checks over src/. */
export function runDesignChecks(
  ctx: CheckContext,
  analyzed: readonly AnalyzedFile[],
  config: DesignConfig,
): CheckResult[] {
  if (analyzed.length === 0) {
    return buildSkippedDesignChecks();
  }
  const summaries = analyzed.map((entry) =>
    analyzeDesignFile(entry.summary.file, entry.tokens, entry.summary, rootsOrDefault(ctx.sourceRoots)),
  );
  return [
    checkShallowModules(summaries, config),
    checkPassthroughWrappers(summaries, config.maxPassthroughWrappers),
    checkMicroFileSprawl(summaries, config),
    checkApiLeakage(summaries),
    checkArchitectureDoc(ctx, summaries.length, config.minModulesForArchitectureDoc),
  ];
}

function checkShallowModules(
  summaries: readonly DesignFileSummary[],
  config: DesignConfig,
): CheckResult {
  const shallow = summaries.filter((s) => isShallowModule(s, config.shallowExportRatio));
  const status = classifyCount(shallow.length, config.maxShallowModules);
  if (status === "pass") {
    return {
      id: "design.shallow-modules",
      category: "design",
      status: "pass",
      severity: "info",
      message: "No shallow modules with disproportionately thin exported APIs detected in src/.",
    };
  }
  const list = shallow
    .slice(0, 3)
    .map((s) => `${s.file} (${String(s.exportedFnCount)} exports, avg ${s.avgExportedFnLoc.toFixed(1)} LOC)`)
    .join(", ");
  return {
    id: "design.shallow-modules",
    category: "design",
    status,
    severity: status === "fail" ? "error" : "warn",
    ...(shallow[0]?.file !== undefined ? { path: shallow[0].file } : {}),
    message: `Detected ${String(shallow.length)} shallow module(s) in src/: ${list}.`,
    remediation: "Consolidate thin exported helpers into deeper cohesive modules with smaller public surfaces.",
  };
}

function isShallowModule(summary: DesignFileSummary, ratioThreshold: number): boolean {
  if (!isLogicModule(summary) || summary.exportedFnCount < 2) return false;
  const tinyThin = summary.avgExportedFnLoc <= 4 && summary.codeLines <= 30;
  const highRatio =
    summary.exportedSymbols >= 3 &&
    summary.exportedSymbols / summary.codeLines >= ratioThreshold &&
    summary.avgExportedFnLoc <= 5;
  return tinyThin || highRatio;
}

function isLogicModule(summary: DesignFileSummary): boolean {
  return !summary.isBarrel && !summary.isTypeOnly && !summary.isEntrypoint && summary.codeLines > 0;
}

function checkPassthroughWrappers(
  summaries: readonly DesignFileSummary[],
  limit: ThresholdPair,
): CheckResult {
  const wrappers: PassthroughWrapper[] = summaries.flatMap((s) => s.passthroughWrappers);
  const status = classifyCount(wrappers.length, limit);
  if (status === "pass") {
    return {
      id: "design.passthrough-wrappers",
      category: "design",
      status: "pass",
      severity: "info",
      message: "No pure pass-through wrapper functions detected in src/.",
    };
  }
  const sample = wrappers
    .slice(0, 3)
    .map((w) => `${w.file}:${String(w.line)} ${w.name}() -> ${w.target}()`)
    .join(", ");
  return {
    id: "design.passthrough-wrappers",
    category: "design",
    status,
    severity: status === "fail" ? "error" : "warn",
    ...(wrappers[0]?.file !== undefined ? { path: wrappers[0].file } : {}),
    message: `Detected ${String(wrappers.length)} pass-through wrapper(s): ${sample}.`,
    remediation: "Remove thin forwarding wrappers or add real validation, transformation, or abstraction.",
  };
}

function checkMicroFileSprawl(
  summaries: readonly DesignFileSummary[],
  config: DesignConfig,
): CheckResult {
  const microFiles = summaries.filter((s) => isLogicModule(s) && s.codeLines < config.minMicroFileLoc);
  const status = classifyCount(microFiles.length, config.maxMicroFiles);
  if (status === "pass") {
    return {
      id: "design.micro-file-sprawl",
      category: "design",
      status: "pass",
      severity: "info",
      message: `No micro-file sprawl (< ${String(config.minMicroFileLoc)} code LOC) detected in src/.`,
    };
  }
  const sample = microFiles
    .slice(0, 3)
    .map((f) => `${f.file} (${String(f.codeLines)} LOC)`)
    .join(", ");
  return {
    id: "design.micro-file-sprawl",
    category: "design",
    status,
    severity: status === "fail" ? "error" : "warn",
    ...(microFiles[0]?.file !== undefined ? { path: microFiles[0].file } : {}),
    message: `Detected ${String(microFiles.length)} micro-file(s) under ${String(config.minMicroFileLoc)} code LOC: ${sample}.`,
    remediation: "Merge tiny single-purpose fragments back into cohesive domain modules.",
  };
}

function checkApiLeakage(summaries: readonly DesignFileSummary[]): CheckResult {
  const issues: ApiLeakageIssue[] = summaries.flatMap((s) => s.apiLeakageIssues);
  if (issues.length === 0) {
    return {
      id: "design.api-leakage",
      category: "design",
      status: "pass",
      severity: "info",
      message: "Public API exports are explicit and free of wildcard or untyped-bag leakage.",
    };
  }
  const sample = issues
    .slice(0, 3)
    .map((item) => `${item.file}:${String(item.line)} (${item.reason})`)
    .join("; ");
  return {
    id: "design.api-leakage",
    category: "design",
    status: "fail",
    severity: "error",
    ...(issues[0]?.file !== undefined ? { path: issues[0].file } : {}),
    message: `Public API leakage detected (${String(issues.length)}): ${sample}.`,
    remediation: "Use explicit named exports in src/index.ts and typed option interfaces instead of untyped bags.",
  };
}

function checkArchitectureDoc(
  ctx: CheckContext,
  srcModuleCount: number,
  minModules: number,
): CheckResult {
  if (srcModuleCount < minModules) {
    return {
      id: "design.architecture-doc",
      category: "design",
      status: "pass",
      severity: "info",
      message: `Compact repository (${String(srcModuleCount)} src/ modules < ${String(minModules)}); standalone ARCHITECTURE.md optional.`,
    };
  }
  const foundPath = findArchitectureDocPath(ctx);
  if (foundPath !== null) {
    return {
      id: "design.architecture-doc",
      category: "design",
      status: "pass",
      severity: "info",
      path: foundPath,
      message: `${foundPath} documents module boundaries for this ${String(srcModuleCount)}-module repository.`,
    };
  }
  return {
    id: "design.architecture-doc",
    category: "design",
    status: "warn",
    severity: "warn",
    path: "ARCHITECTURE.md",
    message: `Repository has ${String(srcModuleCount)} src/ modules without ARCHITECTURE.md (or ## Architecture in README.md).`,
    remediation: "Add ARCHITECTURE.md documenting module boundaries, layer rules, and data flow.",
  };
}

function findArchitectureDocPath(ctx: CheckContext): string | null {
  for (const relPath of ["ARCHITECTURE.md", "docs/ARCHITECTURE.md"]) {
    const doc = readRepoFileBounded(ctx.rootDir, relPath, ctx.maxFileBytes);
    if (doc.content !== null && doc.content.trim().length >= MIN_ARCHITECTURE_DOC_CHARS) return relPath;
  }
  const readme = readRepoFileBounded(ctx.rootDir, "README.md", ctx.maxFileBytes);
  if (readme.content !== null && /^##\s+Architecture\b/im.test(readme.content)) return "README.md";
  return null;
}

function buildSkippedDesignChecks(): CheckResult[] {
  const ids = [
    "design.shallow-modules",
    "design.passthrough-wrappers",
    "design.micro-file-sprawl",
    "design.api-leakage",
    "design.architecture-doc",
  ];
  return ids.map((id) => ({
    id,
    category: "design",
    status: "skip",
    severity: "info",
    message: "No TS/JS source files found under src/.",
  }));
}

function classifyCount(count: number, limit: ThresholdPair): "pass" | "warn" | "fail" {
  if (count > limit.fail) return "fail";
  if (count > limit.warn) return "warn";
  return "pass";
}
