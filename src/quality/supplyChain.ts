/**
 * Supply-chain and API-surface hygiene scanner (v0.4.0).
 *
 * Flags phantom imports, install lifecycle scripts, and runtime dependency
 * budgets above the configured limit.
 *
 * @packageDocumentation
 */

import { builtinModules } from "node:module";
import { collectModuleRefs } from "./model.js";
import type { QualityHit, RepoModel, SourceUnit } from "./model.js";

const BUILTINS = new Set(builtinModules);
const LIFECYCLE = ["preinstall", "install", "postinstall"];

function packageNameOf(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0] ?? spec;
}

function declaredPackages(pkg: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const section = pkg[key];
    if (typeof section === "object" && section !== null && !Array.isArray(section)) {
      for (const name of Object.keys(section)) out.add(name);
    }
  }
  return out;
}

function isBuiltin(spec: string): boolean {
  if (spec.startsWith("node:")) return true;
  return BUILTINS.has(spec) || BUILTINS.has(spec.split("/")[0] ?? spec);
}

function isLocalSpecifier(spec: string): boolean {
  return spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("#");
}

function undeclaredName(spec: string, declared: ReadonlySet<string>): string | null {
  if (isLocalSpecifier(spec) || isBuiltin(spec)) return null;
  const name = packageNameOf(spec);
  return declared.has(name) ? null : name;
}

function phantomHitsForUnit(unit: SourceUnit, declared: ReadonlySet<string>): QualityHit[] {
  const hits: QualityHit[] = [];
  const seen = new Set<string>();
  for (const ref of collectModuleRefs(unit.tokens)) {
    const name = undeclaredName(ref.spec, declared);
    if (name === null || seen.has(name)) continue;
    seen.add(name);
    hits.push({ file: unit.file, line: ref.line, detail: `imports undeclared package ${name}` });
  }
  return hits;
}

/** Find imports in src/ and tests that are not declared in package.json or built in. */
export function findPhantomImports(model: RepoModel): QualityHit[] {
  if (model.pkg === null) return [];
  const declared = declaredPackages(model.pkg);
  return [...model.src, ...model.tests].flatMap((unit) => phantomHitsForUnit(unit, declared));
}

/** Find install lifecycle scripts. */
export function findLifecycleScripts(model: RepoModel): QualityHit[] {
  const scripts = model.pkg?.scripts;
  if (typeof scripts !== "object" || scripts === null || Array.isArray(scripts)) return [];
  return LIFECYCLE.filter((name) => name in scripts).map((name) => ({
    file: "package.json",
    line: 1,
    detail: `${name} lifecycle script`,
  }));
}

/** Count runtime dependencies. */
export function runtimeDependencyCount(model: RepoModel): number {
  const deps = model.pkg?.dependencies;
  if (typeof deps !== "object" || deps === null || Array.isArray(deps)) return 0;
  return Object.keys(deps).length;
}
