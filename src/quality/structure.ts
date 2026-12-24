/**
 * Dead-code, clone, and dependency-direction scanners (v0.4.0).
 *
 * hygiene.dead-exports, hygiene.code-clones, hygiene.dependency-direction.
 *
 * @packageDocumentation
 */

import type { Token } from "../analyzer/tokenizer.js";
import { collectModuleRefs, resolveRelative } from "./model.js";
import type { QualityHit, RepoModel, SourceUnit } from "./model.js";

const DECL_KEYWORDS = new Set(["function", "class", "interface", "enum", "const", "let", "var", "type", "namespace"]);

interface ExportedName {
  readonly name: string;
  readonly line: number;
}

function braceDepths(tokens: readonly Token[]): number[] {
  const depths: number[] = [];
  let depth = 0;
  for (const tok of tokens) {
    depths.push(depth);
    if (tok.value === "{") depth += 1;
    else if (tok.value === "}") depth = Math.max(0, depth - 1);
  }
  return depths;
}

function listEntryName(tokens: readonly Token[], i: number): string | null {
  const tok = tokens[i];
  if (tok?.kind !== "ident" || tok.value === "type" || tok.value === "as") return null;
  if (tokens[i + 1]?.value !== "as") return tok.value;
  const alias = tokens[i + 2];
  return alias?.kind === "ident" ? alias.value : tok.value;
}

function namesFromList(tokens: readonly Token[], open: number): string[] {
  const names: string[] = [];
  for (let i = open + 1; i < tokens.length && tokens[i]?.value !== "}"; i += 1) {
    const name = listEntryName(tokens, i);
    if (name !== null) names.push(name);
    if (tokens[i + 1]?.value === "as") i += 2;
  }
  return names;
}

function identAfter(tokens: readonly Token[], j: number): string | null {
  const tok = tokens[j];
  return tok?.kind === "ident" ? tok.value : null;
}

function declaredName(tokens: readonly Token[], i: number): string | null {
  for (let j = i; j < Math.min(tokens.length, i + 4); j += 1) {
    const tok = tokens[j];
    if (tok?.kind !== "ident" || !DECL_KEYWORDS.has(tok.value)) continue;
    if (tokens[j + 1]?.value === "*") return identAfter(tokens, j + 2);
    return identAfter(tokens, j + 1);
  }
  return null;
}

function exportListNames(tokens: readonly Token[], i: number, line: number): ExportedName[] {
  const after = tokens[findClose(tokens, i + 1)]?.value;
  if (after === "from") return [];
  return namesFromList(tokens, i + 1).map((name) => ({ name, line }));
}

function exportDeclarationNames(tokens: readonly Token[], i: number, line: number): ExportedName[] {
  const next = tokens[i + 1]?.value;
  if (next === "*" || next === "default") return [];
  const name = declaredName(tokens, i + 1);
  if (name === null || name === "default") return [];
  return [{ name, line }];
}

/** Collect top-level exported names of a module (excluding re-exports and default). */
export function collectExportedNames(tokens: readonly Token[]): ExportedName[] {
  const depths = braceDepths(tokens);
  const out: ExportedName[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok?.kind !== "ident" || tok.value !== "export" || depths[i] !== 0) continue;
    if (tokens[i + 1]?.value === "{") out.push(...exportListNames(tokens, i, tok.line));
    else out.push(...exportDeclarationNames(tokens, i, tok.line));
  }
  return out;
}

function findClose(tokens: readonly Token[], open: number): number {
  for (let i = open + 1; i < tokens.length; i += 1) {
    if (tokens[i]?.value === "}") return i + 1;
  }
  return tokens.length;
}

function identIndex(units: readonly SourceUnit[]): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const u of units) {
    for (const tok of u.tokens) {
      if (tok.kind !== "ident") continue;
      const set = index.get(tok.value) ?? new Set<string>();
      set.add(u.file);
      index.set(tok.value, set);
    }
  }
  return index;
}

function countIdents(tokens: readonly Token[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tok of tokens) {
    if (tok.kind === "ident") counts.set(tok.value, (counts.get(tok.value) ?? 0) + 1);
  }
  return counts;
}

function importEdges(units: readonly SourceUnit[], known: ReadonlySet<string>): Map<string, Set<string>> {
  const importedBy = new Map<string, Set<string>>();
  for (const u of units) {
    for (const ref of collectModuleRefs(u.tokens)) {
      const target = resolveRelative(u.file, ref.spec, known);
      if (target === null || target === u.file) continue;
      const set = importedBy.get(target) ?? new Set<string>();
      set.add(u.file);
      importedBy.set(target, set);
    }
  }
  return importedBy;
}

interface UsageIndex {
  readonly importedBy: ReadonlyMap<string, ReadonlySet<string>>;
  readonly usage: ReadonlyMap<string, ReadonlySet<string>>;
}

function unusedExportHits(unit: SourceUnit, index: UsageIndex): QualityHit[] {
  const localCounts = countIdents(unit.tokens);
  const hits: QualityHit[] = [];
  for (const exp of collectExportedNames(unit.tokens)) {
    const users = index.usage.get(exp.name) ?? new Set<string>();
    const usedElsewhere = [...users].some((f) => f !== unit.file);
    if (!usedElsewhere && (localCounts.get(exp.name) ?? 0) <= 1) {
      hits.push({ file: unit.file, line: exp.line, detail: `unused export ${exp.name}` });
    }
  }
  return hits;
}

function deadExportHitsForUnit(model: RepoModel, unit: SourceUnit, index: UsageIndex): QualityHit[] {
  if (model.entryFiles.has(unit.file)) return [];
  if (!index.importedBy.has(unit.file)) {
    return [{ file: unit.file, line: 1, detail: "orphan module (not imported by any src/ or test file)" }];
  }
  return unusedExportHits(unit, index);
}

/** Find unused internal exports and orphan src/ modules. */
export function findDeadExports(model: RepoModel): QualityHit[] {
  const units = [...model.src, ...model.tests];
  const known = new Set(units.map((u) => u.file));
  const index: UsageIndex = { importedBy: importEdges(units, known), usage: identIndex(units) };
  return model.src.flatMap((unit) => deadExportHitsForUnit(model, unit, index));
}

const OUTER_ROLES = new Set(["cli", "adapter"]);

function outwardImportHit(model: RepoModel, unit: SourceUnit, ref: { readonly spec: string; readonly line: number }, known: ReadonlySet<string>): QualityHit | null {
  const target = resolveRelative(unit.file, ref.spec, known);
  if (target === null) return null;
  const targetRole = model.roles.get(target);
  if (targetRole === undefined || !OUTER_ROLES.has(targetRole)) return null;
  const role = model.roles.get(unit.file) ?? "core";
  return { file: unit.file, line: ref.line, detail: `${role} module imports ${targetRole} module ${target}` };
}

function isOuterUnit(model: RepoModel, unit: SourceUnit): boolean {
  const role = model.roles.get(unit.file);
  return role !== undefined && OUTER_ROLES.has(role);
}

/** Find core/entry modules that import CLI, bin, adapter, or formatter modules. */
export function findDependencyDirectionViolations(model: RepoModel): QualityHit[] {
  const known = new Set(model.src.map((u) => u.file));
  const hits: QualityHit[] = [];
  for (const unit of model.src) {
    if (isOuterUnit(model, unit)) continue;
    for (const ref of collectModuleRefs(unit.tokens)) {
      const hit = outwardImportHit(model, unit, ref, known);
      if (hit !== null) hits.push(hit);
    }
  }
  return hits;
}

export { findCodeClones } from "./clones.js";
