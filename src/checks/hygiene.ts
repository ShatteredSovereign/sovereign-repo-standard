/**
 * Code safety and hygiene checks: swallowed catches, explicit any,
 * strict TypeScript, and zero-warning ESLint configuration.
 *
 * @packageDocumentation
 */

import { readRepoFileBounded, repoFileExists } from "../fsSafe.js";
import type { CheckResult, FileMetricSummary } from "../types.js";
import type { CheckContext } from "./docs.js";
import type { ParsedPackageJson } from "./packageJson.js";

/** Run code-safety and toolchain hygiene checks. */
export function runHygieneChecks(
  ctx: CheckContext,
  pkg: ParsedPackageJson | null,
  analyzedFiles: readonly FileMetricSummary[],
): CheckResult[] {
  return [
    checkSwallowedCatches(analyzedFiles),
    checkExplicitAny(analyzedFiles),
    checkStrictTypeScript(ctx),
    checkZeroWarningEslint(pkg),
  ];
}

function checkSwallowedCatches(files: readonly FileMetricSummary[]): CheckResult {
  if (files.length === 0) {
    return {
      id: "hygiene.swallowed-catch",
      category: "hygiene",
      status: "skip",
      severity: "info",
      message: "No TS/JS source files found under src/.",
    };
  }
  const hits: string[] = [];
  for (const f of files) {
    for (const line of f.swallowedCatchLines) {
      hits.push(`${f.file}:${String(line)}`);
    }
  }
  if (hits.length === 0) {
    return {
      id: "hygiene.swallowed-catch",
      category: "hygiene",
      status: "pass",
      severity: "info",
      message: "No unannotated swallowed catch blocks detected in src/.",
    };
  }
  return {
    id: "hygiene.swallowed-catch",
    category: "hygiene",
    status: "fail",
    severity: "error",
    message: `Found ${String(hits.length)} empty swallowed catch block(s): ${hits.slice(0, 4).join(", ")}.`,
    remediation: "Handle or rethrow the error, or add an explicit intent comment inside the catch block.",
  };
}

function checkExplicitAny(files: readonly FileMetricSummary[]): CheckResult {
  if (files.length === 0) {
    return {
      id: "hygiene.no-explicit-any",
      category: "hygiene",
      status: "skip",
      severity: "info",
      message: "No TS/JS source files found under src/.",
    };
  }
  const hits: string[] = [];
  for (const f of files) {
    for (const line of f.explicitAnyLines) {
      hits.push(`${f.file}:${String(line)}`);
    }
  }
  if (hits.length === 0) {
    return {
      id: "hygiene.no-explicit-any",
      category: "hygiene",
      status: "pass",
      severity: "info",
      message: "No explicit any type annotations or casts found in src/.",
    };
  }
  return {
    id: "hygiene.no-explicit-any",
    category: "hygiene",
    status: "fail",
    severity: "error",
    message: `Found ${String(hits.length)} explicit any usage(s): ${hits.slice(0, 4).join(", ")}.`,
    remediation: "Replace any with unknown and narrow with explicit type guards.",
  };
}

function checkStrictTypeScript(ctx: CheckContext): CheckResult {
  const tsconfigPath = ctx.tsconfigPath ?? "tsconfig.json";
  const hasTsFiles = ctx.files.some((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
  const hasTsConfig = repoFileExists(ctx.rootDir, tsconfigPath);
  if (!hasTsFiles && !hasTsConfig) {
    return {
      id: "hygiene.strict-typescript",
      category: "hygiene",
      status: "skip",
      severity: "info",
      message: "Repository has no TypeScript files or tsconfig.json.",
    };
  }
  if (!hasTsConfig) {
    return {
      id: "hygiene.strict-typescript",
      category: "hygiene",
      status: "fail",
      severity: "error",
      path: tsconfigPath,
      message: `TypeScript files exist but ${tsconfigPath} is missing.`,
      remediation: `Add ${tsconfigPath} with compilerOptions.strict set to true.`,
    };
  }
  return inspectTsConfig(ctx, tsconfigPath);
}

function inspectTsConfig(ctx: CheckContext, tsconfigPath: string): CheckResult {
  const readRes = readRepoFileBounded(ctx.rootDir, tsconfigPath, ctx.maxFileBytes);
  if (!readRes.exists || readRes.content === null) {
    return {
      id: "hygiene.strict-typescript",
      category: "hygiene",
      status: "fail",
      severity: "error",
      path: tsconfigPath,
      message: `Could not read ${tsconfigPath}.`,
      remediation: `Ensure ${tsconfigPath} is readable and sets compilerOptions.strict: true.`,
    };
  }
  const hasStrict = /"strict"\s*:\s*true/.test(readRes.content);
  if (!hasStrict) {
    return {
      id: "hygiene.strict-typescript",
      category: "hygiene",
      status: "fail",
      severity: "error",
      path: tsconfigPath,
      message: `${tsconfigPath} does not enable "strict": true.`,
      remediation: `Set "strict": true inside compilerOptions in ${tsconfigPath}.`,
    };
  }
  return {
    id: "hygiene.strict-typescript",
    category: "hygiene",
    status: "pass",
    severity: "info",
    path: tsconfigPath,
    message: `${tsconfigPath} enables "strict": true.`,
  };
}

function checkZeroWarningEslint(pkg: ParsedPackageJson | null): CheckResult {
  const rawLint = pkg?.scripts?.["lint"];
  const lint = typeof rawLint === "string" ? rawLint : "";
  const ok = /--max-warnings(?:=|\s+)0\b/.test(lint);
  if (ok) {
    return {
      id: "hygiene.eslint-zero-warnings",
      category: "hygiene",
      status: "pass",
      severity: "info",
      path: "package.json",
      message: "package.json lint script enforces --max-warnings 0.",
    };
  }
  return {
    id: "hygiene.eslint-zero-warnings",
    category: "hygiene",
    status: "fail",
    severity: "error",
    path: "package.json",
    message: "package.json scripts.lint is missing or does not enforce --max-warnings 0.",
    remediation: 'Configure scripts.lint to run ESLint with "--max-warnings 0".',
  };
}
