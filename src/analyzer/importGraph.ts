/**
 * Deterministic local import-graph builder, DFS cycle detector, fan-out counter,
 * and library-to-CLI layer boundary checker.
 *
 * @packageDocumentation
 */

import * as path from "node:path";
import type { Token } from "./tokenizer.js";
import { matchesTsconfigAlias, resolveTsconfigAlias } from "./tsconfigPaths.js";
import type { TsconfigPathConfig } from "./tsconfigPaths.js";

/** Result of analyzing local imports across src/ files. */
export interface ImportGraphResult {
  readonly adjacency: ReadonlyMap<string, readonly string[]>;
  readonly fanOutByFile: ReadonlyMap<string, number>;
  readonly cycles: readonly (readonly string[])[];
  readonly layerViolations: readonly { readonly file: string; readonly target: string }[];
}

const RESOLVE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const CLI_ENTRY_RE = /(?:^|\/)(?:cli|bin)\.[cm]?[jt]sx?$/;

/** Extract relative (and optional tsconfig-aliased) module specifiers from a tokenized TS/JS file. */
export function extractRelativeImports(
  tokens: readonly Token[],
  tsconfigPaths?: TsconfigPathConfig | null,
): string[] {
  const specs = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === undefined || tok.kind !== "ident") continue;
    const spec = readSpecifierAt(tokens, i);
    if (spec !== null && isLocalSpecifier(spec, tsconfigPaths)) {
      specs.add(spec);
    }
  }
  return [...specs].sort();
}

/** Build the resolved local import graph and detect cycles and layer violations. */
export function analyzeImportGraph(
  files: readonly string[],
  rawImportsByFile: ReadonlyMap<string, readonly string[]>,
  tsconfigPaths?: TsconfigPathConfig | null,
): ImportGraphResult {
  const knownFiles = new Set(files);
  const adjacency = new Map<string, readonly string[]>();
  const fanOutByFile = new Map<string, number>();
  const layerViolations: { file: string; target: string }[] = [];

  for (const file of [...files].sort()) {
    const raw = rawImportsByFile.get(file) ?? [];
    const resolved = resolveImportsForFile(file, raw, knownFiles, tsconfigPaths);
    adjacency.set(file, resolved);
    fanOutByFile.set(file, resolved.length);
    collectLayerViolations(file, resolved, layerViolations);
  }

  const cycles = detectCycles(adjacency);
  return { adjacency, fanOutByFile, cycles, layerViolations };
}

function readSpecifierAt(tokens: readonly Token[], idx: number): string | null {
  const val = tokens[idx]?.value;
  if (val === "from") {
    return unquoteStringToken(tokens[idx + 1]);
  }
  if (val === "import") {
    const next = tokens[idx + 1];
    if (next?.kind === "string") return unquoteStringToken(next);
    if (next?.kind === "punct" && next.value === "(") {
      return unquoteStringToken(tokens[idx + 2]);
    }
  }
  return null;
}

function unquoteStringToken(tok: Token | undefined): string | null {
  if (tok === undefined || tok.kind !== "string" || tok.value.length < 2) return null;
  const first = tok.value[0];
  const last = tok.value[tok.value.length - 1];
  if ((first === "'" || first === '"') && first === last) {
    return tok.value.slice(1, -1);
  }
  return null;
}

function isLocalSpecifier(spec: string, tsconfigPaths?: TsconfigPathConfig | null): boolean {
  if (spec.startsWith("./") || spec.startsWith("../")) return true;
  if (tsconfigPaths !== undefined && tsconfigPaths !== null) {
    return matchesTsconfigAlias(spec, tsconfigPaths);
  }
  return false;
}

function resolveImportsForFile(
  fromFile: string,
  specs: readonly string[],
  knownFiles: ReadonlySet<string>,
  tsconfigPaths?: TsconfigPathConfig | null,
): string[] {
  const targets = new Set<string>();
  const dir = path.posix.dirname(fromFile);
  for (const spec of specs) {
    const candidate = resolveImportSpec(dir, spec, knownFiles, tsconfigPaths);
    if (candidate !== null && candidate !== fromFile) {
      targets.add(candidate);
    }
  }
  return [...targets].sort();
}

function resolveImportSpec(
  fromDir: string,
  spec: string,
  knownFiles: ReadonlySet<string>,
  tsconfigPaths?: TsconfigPathConfig | null,
): string | null {
  if (spec.startsWith("./") || spec.startsWith("../")) {
    return resolveSingleImport(fromDir, spec, knownFiles);
  }
  if (tsconfigPaths !== undefined && tsconfigPaths !== null) {
    return resolveTsconfigAlias(spec, tsconfigPaths, knownFiles);
  }
  return null;
}

function resolveSingleImport(
  fromDir: string,
  spec: string,
  knownFiles: ReadonlySet<string>,
): string | null {
  const joined = path.posix.normalize(path.posix.join(fromDir, spec));
  if (knownFiles.has(joined)) return joined;
  const stripped = joined.replace(/\.[cm]?[jt]sx?$/, "");
  for (const ext of RESOLVE_EXTS) {
    const direct = stripped + ext;
    if (knownFiles.has(direct)) return direct;
  }
  for (const ext of RESOLVE_EXTS) {
    const idxFile = path.posix.join(stripped, "index" + ext);
    if (knownFiles.has(idxFile)) return idxFile;
  }
  return null;
}

function collectLayerViolations(
  file: string,
  targets: readonly string[],
  out: { file: string; target: string }[],
): void {
  if (CLI_ENTRY_RE.test(file)) return;
  for (const target of targets) {
    if (CLI_ENTRY_RE.test(target)) {
      out.push({ file, target });
    }
  }
}

interface DfsState {
  readonly adjacency: ReadonlyMap<string, readonly string[]>;
  readonly color: Map<string, number>;
  readonly stack: string[];
  readonly seenKeys: Set<string>;
  readonly cycles: string[][];
}

function detectCycles(adjacency: ReadonlyMap<string, readonly string[]>): string[][] {
  const state: DfsState = {
    adjacency,
    color: new Map<string, number>(),
    stack: [],
    seenKeys: new Set<string>(),
    cycles: [],
  };
  for (const node of [...adjacency.keys()].sort()) {
    if ((state.color.get(node) ?? 0) === 0) {
      dfsVisit(node, state);
    }
  }
  return state.cycles;
}

function dfsVisit(node: string, st: DfsState): void {
  st.color.set(node, 1);
  st.stack.push(node);
  const neighbors = st.adjacency.get(node) ?? [];
  for (const next of neighbors) {
    const c = st.color.get(next) ?? 0;
    if (c === 1) {
      recordCycle(next, st);
    } else if (c === 0) {
      dfsVisit(next, st);
    }
  }
  st.stack.pop();
  st.color.set(node, 2);
}

function recordCycle(target: string, st: DfsState): void {
  const idx = st.stack.indexOf(target);
  if (idx < 0) return;
  const ring = st.stack.slice(idx);
  const canonical = canonicalizeCycle(ring);
  const key = canonical.join("->");
  if (st.seenKeys.has(key)) return;
  st.seenKeys.add(key);
  st.cycles.push([...canonical, canonical[0] ?? target]);
}

function canonicalizeCycle(ring: readonly string[]): string[] {
  if (ring.length === 0) return [];
  let minIdx = 0;
  for (let i = 1; i < ring.length; i += 1) {
    const curr = ring[i] ?? "";
    const best = ring[minIdx] ?? "";
    if (curr < best) minIdx = i;
  }
  return [...ring.slice(minIdx), ...ring.slice(0, minIdx)];
}
