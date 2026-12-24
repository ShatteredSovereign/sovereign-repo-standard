/**
 * Summary aggregation helpers for architecture and complexity analysis.
 *
 * @packageDocumentation
 */

import type { ArchitectureSummary, FileMetricSummary } from "../types.js";

/** Build aggregate ArchitectureSummary and top hotspots from analyzed files. */
export function buildArchitectureSummary(
  files: readonly FileMetricSummary[],
  cycles: readonly (readonly string[])[],
): ArchitectureSummary {
  const fns = files.flatMap((f) => f.functions);
  const hotspots = [...fns]
    .sort((a, b) => b.cognitive - a.cognitive || b.cyclomatic - a.cyclomatic || a.file.localeCompare(b.file))
    .slice(0, 8);
  const fileHotspots = files
    .map((f) => ({
      file: f.file,
      codeLines: f.codeLines,
      fileCognitive: f.fileCognitive,
      maxFnCognitive: f.functions.reduce((m, fn) => Math.max(m, fn.cognitive), 0),
      fanOut: f.fanOut,
    }))
    .sort((a, b) => b.fileCognitive - a.fileCognitive || b.codeLines - a.codeLines)
    .slice(0, 8);

  return {
    filesAnalyzed: files.length,
    functionsAnalyzed: fns.length,
    maxFileLoc: maxNum(files.map((f) => f.codeLines)),
    maxFunctionLoc: maxNum(fns.map((fn) => fn.loc)),
    maxParams: maxNum(fns.map((fn) => fn.params)),
    maxNestingDepth: maxNum(fns.map((fn) => fn.maxNesting)),
    maxCyclomatic: maxNum(fns.map((fn) => fn.cyclomatic)),
    maxCognitive: maxNum(fns.map((fn) => fn.cognitive)),
    maxFileCognitive: maxNum(files.map((f) => f.fileCognitive)),
    totalCognitive: files.reduce((acc, f) => acc + f.fileCognitive, 0),
    maxFanOut: maxNum(files.map((f) => f.fanOut)),
    circularImports: cycles,
    swallowedCatches: files.reduce((acc, f) => acc + f.swallowedCatchLines.length, 0),
    explicitAny: files.reduce((acc, f) => acc + f.explicitAnyLines.length, 0),
    minFileCoveragePct: null,
    hotspots,
    fileHotspots,
  };
}

/** Return an empty ArchitectureSummary when src/ has no analyzable files. */
export function emptyArchitectureSummary(): ArchitectureSummary {
  return {
    filesAnalyzed: 0,
    functionsAnalyzed: 0,
    maxFileLoc: 0,
    maxFunctionLoc: 0,
    maxParams: 0,
    maxNestingDepth: 0,
    maxCyclomatic: 0,
    maxCognitive: 0,
    maxFileCognitive: 0,
    totalCognitive: 0,
    maxFanOut: 0,
    circularImports: [],
    swallowedCatches: 0,
    explicitAny: 0,
    minFileCoveragePct: null,
    hotspots: [],
    fileHotspots: [],
  };
}

function maxNum(values: readonly number[]): number {
  let m = 0;
  for (const v of values) {
    if (v > m) m = v;
  }
  return m;
}
