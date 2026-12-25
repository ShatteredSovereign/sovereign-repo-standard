/**
 * Deterministic packed-tarball and package.json exports/types/bin verification
 * (publint / arethetypeswrong-style checks with zero third-party dependencies).
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { CheckResult } from "../types.js";

/** Subset of package.json fields inspected for packaging integrity. */
export interface PackageExportsManifest {
  readonly type?: string;
  readonly main?: string;
  readonly types?: string;
  readonly typings?: string;
  readonly exports?: unknown;
  readonly bin?: unknown;
  readonly files?: unknown;
}

interface DeclaredTarget {
  readonly field: string;
  readonly condition: string;
  readonly target: string;
}

interface CollectState {
  readonly targets: DeclaredTarget[];
  readonly issues: string[];
}

interface ValidateContext {
  readonly resolvedRoot: string;
  readonly isEsm: boolean;
  readonly filesField: readonly string[] | undefined;
  readonly issues: string[];
}

const BUILD_DIR_RE = /^(dist|build|lib|out)\//;
const DTS_EXT_RE = /\.d\.[cm]?ts$/;
const ALWAYS_INCLUDED_FILES = new Set(["package.json", "readme", "readme.md", "license", "license.md"]);
const MAX_ISSUES_LISTED = 6;
const MAX_GLOB_PATTERN_CHARS = 200;
const MAX_GLOB_WILDCARDS = 8;

/** Verify package.json exports, main, types, bin, files inclusion, and ESM/CJS conditions. */
export function runPackageExportsCheck(
  rootDir: string,
  pkg: PackageExportsManifest | null,
): CheckResult {
  if (pkg === null) {
    return {
      id: "package.exports-targets",
      category: "package",
      status: "skip",
      severity: "info",
      path: "package.json",
      message: "No valid package.json found; skipping package exports and tarball target verification.",
    };
  }

  const state: CollectState = { targets: [], issues: [] };
  collectDeclaredTargets(pkg, state);
  if (state.targets.length === 0 && state.issues.length === 0) {
    return {
      id: "package.exports-targets",
      category: "package",
      status: "skip",
      severity: "info",
      path: "package.json",
      message: "package.json declares no main, types, bin, or exports targets to verify.",
    };
  }

  const filesField = Array.isArray(pkg.files)
    ? pkg.files.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  const validateCtx: ValidateContext = {
    resolvedRoot: path.resolve(rootDir),
    isEsm: pkg.type === "module",
    filesField,
    issues: state.issues,
  };
  for (const entry of state.targets) {
    validateTargetEntry(validateCtx, entry);
  }

  return buildExportsCheckResult(state.targets.length, state.issues);
}

function collectDeclaredTargets(pkg: PackageExportsManifest, state: CollectState): void {
  if (typeof pkg.main === "string" && pkg.main.trim().length > 0) {
    state.targets.push({ field: "main", condition: "main", target: pkg.main.trim() });
  }
  const topTypes = pkg.types ?? pkg.typings;
  if (typeof topTypes === "string" && topTypes.trim().length > 0) {
    state.targets.push({ field: "types", condition: "types", target: topTypes.trim() });
  }
  collectBinTargets(pkg.bin, state.targets);
  if (pkg.exports !== undefined) {
    collectExportsValue(pkg.exports, "exports", "default", state);
  }
}

function collectBinTargets(bin: unknown, targets: DeclaredTarget[]): void {
  if (typeof bin === "string" && bin.trim().length > 0) {
    targets.push({ field: "bin", condition: "bin", target: bin.trim() });
    return;
  }
  if (!isPlainObject(bin)) return;
  for (const [name, value] of Object.entries(bin)) {
    if (typeof value === "string" && value.trim().length > 0) {
      targets.push({ field: `bin.${name}`, condition: "bin", target: value.trim() });
    }
  }
}

function collectExportsValue(
  value: unknown,
  fieldPath: string,
  condition: string,
  state: CollectState,
): void {
  if (typeof value === "string") {
    state.targets.push({ field: fieldPath, condition, target: value.trim() });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectExportsValue(item, fieldPath, condition, state);
    }
    return;
  }
  if (!isPlainObject(value)) return;
  checkTypesConditionOrder(value, fieldPath, state.issues);
  for (const [key, nested] of Object.entries(value)) {
    const nextCond = key.startsWith(".") ? "default" : key;
    collectExportsValue(nested, `${fieldPath}[${key}]`, nextCond, state);
  }
}

function checkTypesConditionOrder(
  obj: Record<string, unknown>,
  fieldPath: string,
  issues: string[],
): void {
  const keys = Object.keys(obj);
  const typesIdx = keys.indexOf("types");
  if (typesIdx <= 0) return;
  const hasRuntimeKeyBefore = keys
    .slice(0, typesIdx)
    .some((k) => k === "import" || k === "require" || k === "default");
  if (hasRuntimeKeyBefore) {
    issues.push(`${fieldPath}: "types" condition must appear before "import"/"require"/"default"`);
  }
}

function validateTargetEntry(ctx: ValidateContext, entry: DeclaredTarget): void {
  if (entry.target.includes("*")) return;
  const normalized = normalizeTargetPath(entry.target);
  if (normalized === null) {
    ctx.issues.push(`${entry.field} points outside package root ("${entry.target}")`);
    return;
  }
  checkConditionMismatch(entry, normalized, ctx.isEsm, ctx.issues);
  if (ctx.filesField !== undefined && !isCoveredByFilesField(normalized, ctx.filesField)) {
    ctx.issues.push(`${entry.field} ("${entry.target}") is not included by package.json "files"`);
  }
  checkTargetExistsOnDisk(ctx.resolvedRoot, entry, normalized, ctx.issues);
}

function checkConditionMismatch(
  entry: DeclaredTarget,
  normalized: string,
  isEsm: boolean,
  issues: string[],
): void {
  if (entry.condition === "types" && !DTS_EXT_RE.test(normalized)) {
    issues.push(`${entry.field} ("${entry.target}") does not point to a .d.ts/.d.mts/.d.cts declaration file`);
    return;
  }
  checkModuleExtMismatch(entry, normalized, isEsm, issues);
}

const MODULE_MISMATCH_RULES: readonly {
  readonly isEsm: boolean;
  readonly condition: string;
  readonly badExt: string;
  readonly reason: string;
}[] = [
  { isEsm: true, condition: "require", badExt: ".js", reason: '"require" in "type": "module" points to .js instead of .cjs' },
  { isEsm: true, condition: "import", badExt: ".cjs", reason: '"import" points to CommonJS .cjs' },
  { isEsm: false, condition: "import", badExt: ".js", reason: '"import" in CJS package points to .js instead of .mjs' },
  { isEsm: false, condition: "require", badExt: ".mjs", reason: '"require" points to ESM .mjs' },
];

function checkModuleExtMismatch(
  entry: DeclaredTarget,
  normalized: string,
  isEsm: boolean,
  issues: string[],
): void {
  const hit = MODULE_MISMATCH_RULES.find(
    (rule) => rule.isEsm === isEsm && rule.condition === entry.condition && normalized.endsWith(rule.badExt),
  );
  if (hit !== undefined) {
    issues.push(`${entry.field} (${hit.reason}: "${entry.target}")`);
  }
}

function checkTargetExistsOnDisk(
  resolvedRoot: string,
  entry: DeclaredTarget,
  normalized: string,
  issues: string[],
): void {
  const buildMatch = BUILD_DIR_RE.exec(normalized);
  if (buildMatch?.[1] !== undefined) {
    const buildDir = path.join(resolvedRoot, buildMatch[1]);
    if (!fs.existsSync(buildDir)) return;
  }
  const abs = path.resolve(resolvedRoot, normalized);
  if (!abs.startsWith(resolvedRoot + path.sep) && abs !== resolvedRoot) {
    issues.push(`${entry.field} escapes package root ("${entry.target}")`);
    return;
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    issues.push(`${entry.field} target file is missing ("${entry.target}")`);
    return;
  }
  if (!isRealpathContained(resolvedRoot, abs)) {
    issues.push(`${entry.field} symlink escapes package root ("${entry.target}")`);
  }
}

function isCoveredByFilesField(relPath: string, filesField: readonly string[]): boolean {
  if (ALWAYS_INCLUDED_FILES.has(relPath.toLowerCase())) return true;
  let included = false;
  for (const rawPattern of filesField) {
    const trimmed = rawPattern.trim();
    if (trimmed.length === 0) continue;
    const negated = trimmed.startsWith("!");
    const pattern = normalizeFilesPattern(negated ? trimmed.slice(1) : trimmed);
    if (matchesFilesPattern(relPath, pattern)) {
      included = !negated;
    }
  }
  return included;
}

function normalizeFilesPattern(pattern: string): string {
  return pattern.split("\\").join("/").replace(/^\.\//, "").replace(/^\/+/, "").replace(/\/+$/, "");
}

function isUnsafeGlobPattern(pattern: string): boolean {
  return pattern.length > MAX_GLOB_PATTERN_CHARS || (pattern.match(/\*/g)?.length ?? 0) > MAX_GLOB_WILDCARDS;
}

function matchesFilesPattern(relPath: string, pattern: string): boolean {
  if (pattern === "" || pattern === "*" || pattern === "**") return true;
  if (!pattern.includes("*")) return relPath === pattern || relPath.startsWith(pattern + "/");
  if (isUnsafeGlobPattern(pattern)) return false;
  const regexStr = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "(?:.+/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${regexStr}(?:/.*)?$`).test(relPath);
}

function normalizeTargetPath(raw: string): string | null {
  const posix = raw.split("\\").join("/").replace(/^\.\//, "");
  if (posix.length === 0 || posix.startsWith("/")) return null;
  const normalized = path.posix.normalize(posix);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    return null;
  }
  return normalized;
}

function buildExportsCheckResult(targetCount: number, issues: readonly string[]): CheckResult {
  if (issues.length === 0) {
    return {
      id: "package.exports-targets",
      category: "package",
      status: "pass",
      severity: "info",
      path: "package.json",
      message: `Verified ${String(targetCount)} package.json export/entry target(s) against files, conditions, and built artifacts.`,
    };
  }
  const shown = issues.slice(0, MAX_ISSUES_LISTED).join("; ");
  const more = issues.length > MAX_ISSUES_LISTED ? `, and ${String(issues.length - MAX_ISSUES_LISTED)} more` : "";
  return {
    id: "package.exports-targets",
    category: "package",
    status: "fail",
    severity: "error",
    path: "package.json",
    message: `Package exports/tarball target verification failed (${String(issues.length)} issue(s)): ${shown}${more}.`,
    remediation: "Ensure every exports/main/types/bin target exists after build, is included in package.json files, puts types first, and matches ESM/CJS extensions.",
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRealpathContained(resolvedRoot: string, absTarget: string): boolean {
  try {
    const realRoot = fs.realpathSync(resolvedRoot);
    const realTarget = fs.realpathSync(absTarget);
    return realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
  } catch {
    // intentional-fallback: unreadable symlink fails closed as uncontained
    return false;
  }
}
