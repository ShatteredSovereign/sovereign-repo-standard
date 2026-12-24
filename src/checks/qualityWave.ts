/**
 * v0.4.0 deterministic quality-wave checks: library purity, type honesty,
 * dead code and clones, dependency direction, bounded resources, test honesty,
 * and supply-chain hygiene.
 *
 * @packageDocumentation
 */

import type { CheckCategory, CheckResult } from "../types.js";
import type { CheckContext } from "./docs.js";
import { loadQualityConfig } from "../quality/config.js";
import type { QualityConfig } from "../quality/config.js";
import { findApiJsdocIssues, findCommentHygieneIssues } from "../quality/comments.js";
import { buildRepoModel, formatHits } from "../quality/model.js";
import type { QualityHit, RepoModel } from "../quality/model.js";
import { findCoreIoImports, findFloatingPromises, findLibrarySideEffects } from "../quality/purity.js";
import { findTestHonestyIssues, findUnboundedResources } from "../quality/resilience.js";
import { findCodeClones, findDeadExports, findDependencyDirectionViolations } from "../quality/structure.js";
import { findLifecycleScripts, findPhantomImports, runtimeDependencyCount } from "../quality/supplyChain.js";
import { findTypeHonestyIssues } from "../quality/typeHonesty.js";

interface Spec {
  readonly id: string;
  readonly category: CheckCategory;
  readonly pass: string;
  readonly remediation: string;
}

function outcome(spec: Spec, hits: readonly QualityHit[], scope: string): CheckResult {
  if (hits.length === 0) {
    return { id: spec.id, category: spec.category, status: "pass", severity: "info", message: spec.pass };
  }
  return {
    id: spec.id,
    category: spec.category,
    status: "warn",
    severity: "warn",
    message: `Found ${String(hits.length)} ${scope}: ${formatHits(hits)}.`,
    ...(hits[0] !== undefined ? { path: hits[0].file } : {}),
    remediation: spec.remediation,
  };
}

function skipped(spec: Spec, reason: string): CheckResult {
  return { id: spec.id, category: spec.category, status: "skip", severity: "info", message: reason };
}

function supplyChainHits(model: RepoModel, cfg: QualityConfig): QualityHit[] {
  const hits = [...findPhantomImports(model), ...findLifecycleScripts(model)];
  const count = runtimeDependencyCount(model);
  if (count > cfg.maxRuntimeDependencies) {
    hits.push({ file: "package.json", line: 1, detail: `${String(count)} runtime dependencies exceeds budget ${String(cfg.maxRuntimeDependencies)}` });
  }
  return hits;
}

function deadExportHits(model: RepoModel, cfg: QualityConfig): QualityHit[] {
  return findDeadExports(model).filter(
    (h) => !cfg.allowDeadExports.some((a) => h.detail === `unused export ${a}` || h.file === a),
  );
}

interface WaveEntry {
  readonly spec: Spec;
  readonly hits: (model: RepoModel, cfg: QualityConfig) => readonly QualityHit[];
  readonly scope: string;
  readonly skipNoSrc: boolean;
}

const WAVE: readonly WaveEntry[] = [
  {
    spec: { id: "purity.library-side-effects", category: "purity", pass: "Library modules contain no process.exit, console output, or ambient process.env reads.", remediation: "Move process.exit, console output, and process.env reads to CLI entrypoints, or inject them as parameters. List non-standard CLI files in quality.cliFiles." },
    hits: (m, c) => findLibrarySideEffects(m, c.cliFiles),
    scope: "library side effect(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "purity.floating-promises", category: "purity", pass: "No unhandled .then() chains detected in src/.", remediation: "Await the promise, return it, or attach .catch()." },
    hits: (m) => findFloatingPromises(m),
    scope: "floating promise chain(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "purity.core-io-boundary", category: "purity", pass: "Pure-core modules do not import filesystem, process, or network built-ins.", remediation: "Keep I/O in the imperative shell and pass data into core modules. Configure quality.coreModules to declare the pure core." },
    hits: (m, c) => (c.enforceCoreIoBoundary ? findCoreIoImports(m, c.coreModules) : []),
    scope: "core I/O boundary violation(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "types.honesty", category: "types", pass: "No explicit any, suppression directives, non-null assertions, or double casts in src/.", remediation: "Parse untrusted input into narrow types at the boundary instead of using any, !, as unknown as, or @ts-ignore." },
    hits: (m) => findTypeHonestyIssues(m),
    scope: "type-honesty issue(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "hygiene.dead-exports", category: "hygiene", pass: "No unused internal exports or orphan modules in src/.", remediation: "Remove dead exports and orphan modules. Allow intentional ones with quality.allowDeadExports." },
    hits: (m, c) => deadExportHits(m, c),
    scope: "dead export or orphan module finding(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "hygiene.code-clones", category: "hygiene", pass: "No large duplicated normalized token blocks across src/.", remediation: "Extract the duplicated block into one shared function or module." },
    hits: (m, c) => findCodeClones(m, c.cloneWindowTokens),
    scope: "copy-paste clone(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "hygiene.dependency-direction", category: "hygiene", pass: "Core modules do not import CLI, adapter, or formatter modules.", remediation: "Invert the dependency: outer layers import core, never the reverse." },
    hits: (m) => findDependencyDirectionViolations(m),
    scope: "dependency-direction violation(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "resilience.bounded-resources", category: "resilience", pass: "External calls use explicit timeouts and reads/concurrency are bounded.", remediation: "Pass an AbortSignal or timeout to fetch/spawn/execFile, bound file reads by size, and cap Promise.all fan-out." },
    hits: (m) => findUnboundedResources(m, 1000),
    scope: "unbounded resource use(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "testing.honesty", category: "testing", pass: "Tests contain no .skip/.only, assertion-free tests, or wall-clock sleeps.", remediation: "Remove .skip/.only, assert concrete expected values, and use fake timers instead of real setTimeout sleeps." },
    hits: (m) => findTestHonestyIssues(m),
    scope: "test-honesty issue(s)",
    skipNoSrc: false,
  },
  {
    spec: { id: "supply-chain.hygiene", category: "supply-chain", pass: "No phantom imports or install lifecycle scripts, and runtime dependencies are within budget.", remediation: "Declare every imported package in package.json, remove install lifecycle scripts, and keep runtime dependencies within quality.maxRuntimeDependencies." },
    hits: (m, c) => supplyChainHits(m, c),
    scope: "supply-chain issue(s)",
    skipNoSrc: false,
  },
];

function evaluateEntry(entry: WaveEntry, model: RepoModel, cfg: QualityConfig, noSrc: boolean): CheckResult {
  if (cfg.disabled.includes(entry.spec.id)) return skipped(entry.spec, `${entry.spec.id} disabled in sovereign-standard.json.`);
  if (entry.skipNoSrc && noSrc) return skipped(entry.spec, "No TS/JS source files found under src/.");
  return outcome(entry.spec, entry.hits(model, cfg), entry.scope);
}

const DOC_WAVE: readonly WaveEntry[] = [
  {
    spec: { id: "docs.api-jsdoc", category: "docs", pass: "src/ modules have header docblocks and documented exports, with no parrot comments or stale @param tags.", remediation: "Add a module-header docblock and JSDoc that states the contract on exported functions, classes, and interfaces; fix or remove stale @param tags." },
    hits: (m) => findApiJsdocIssues(m.src),
    scope: "API documentation issue(s)",
    skipNoSrc: true,
  },
  {
    spec: { id: "docs.comment-hygiene", category: "docs", pass: "No commented-out code, untracked TODO/FIXME/HACK comments, or unexplained magic numbers in src/.", remediation: "Delete commented-out code, add an issue reference (#123 or ABC-123) to TODO/FIXME/HACK comments, and name magic numbers as constants." },
    hits: (m) => findCommentHygieneIssues(m.src),
    scope: "comment-hygiene issue(s)",
    skipNoSrc: true,
  },
];

/** Run all v0.4.0 quality-wave checks. */
export function runQualityWaveChecks(ctx: CheckContext): CheckResult[] {
  const cfg = loadQualityConfig(ctx.rootDir, ctx.maxFileBytes);
  const model = buildRepoModel(ctx, cfg.cliFiles);
  const noSrc = model.src.length === 0;
  return [...WAVE, ...DOC_WAVE].map((entry) => evaluateEntry(entry, model, cfg, noSrc));
}
