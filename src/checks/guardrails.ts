/**
 * Composition of sovereign-repo-guardrails (first-party, zero-dependency) into
 * the sovereign-repo-standard audit: secret scan, unused-export check, npm
 * audit summary, and guardrails smell ratchet.
 *
 * Every rule comes from the guardrails public API; this module only maps
 * guardrails results onto CheckResult records with the same pass/fail
 * semantics as the guardrails CLI.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  advisoriesAtOrAbove,
  auditDependencies,
  compareToBaseline,
  findDeadExports,
  measureProject,
  readBaseline,
  isScanIncomplete,
  scanSecrets,
} from "sovereign-repo-guardrails";
import type { AuditRunner, DeadExport, SecretFinding } from "sovereign-repo-guardrails";
import { readRepoFileBounded } from "../fsSafe.js";
import type { CheckCategory, CheckResult, CheckStatus, GuardrailsSecretsAccounting } from "../types.js";

/** Guardrails baseline file name, as used by `sovereign-repo-guardrails ratchet`. */
export const GUARDRAILS_BASELINE_FILE = ".guardrails-baseline.json";

/** Options for the composed guardrails checks. */
export interface GuardrailsCheckOptions {
  /** Skip every guardrails check (CLI `--no-guardrails`). */
  readonly disabled?: boolean;
  /** Scan staged content (the git index) instead of tracked files (CLI `--staged`). */
  readonly staged?: boolean;
  /** Skip network-dependent npm audit check (CLI `--offline`). */
  readonly offline?: boolean;
  /** Injected npm audit runner, for deterministic tests. */
  readonly auditRunner?: AuditRunner;
}

interface Spec {
  readonly id: string;
  readonly category: CheckCategory;
}

const SECRETS: Spec = { id: "guardrails.secrets", category: "security" };
const DEAD_EXPORTS: Spec = { id: "guardrails.dead-exports", category: "hygiene" };
const NPM_AUDIT: Spec = { id: "guardrails.npm-audit", category: "supply-chain" };
const RATCHET: Spec = { id: "guardrails.ratchet", category: "ratchet" };
const ALL_SPECS: readonly Spec[] = [SECRETS, DEAD_EXPORTS, NPM_AUDIT, RATCHET];

/** Maximum findings listed in one check message. */
const MAX_LISTED = 10;

function result(
  spec: Spec,
  status: CheckStatus,
  message: string,
  extra: { readonly path?: string; readonly remediation?: string } = {},
): CheckResult {
  const severity = status === "fail" ? "error" : status === "warn" ? "warn" : "info";
  return { id: spec.id, category: spec.category, status, severity, message, ...extra };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function listLimited(items: readonly string[]): string {
  const shown = items.slice(0, MAX_LISTED).join(", ");
  return items.length > MAX_LISTED ? `${shown}, and ${String(items.length - MAX_LISTED)} more` : shown;
}

function formatSkipBreakdown(skippedByReason: Readonly<Record<string, number>>): string {
  const parts = Object.entries(skippedByReason)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([reason, count]) => `${String(count)} ${reason}`);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

function secretsCheckWithAccounting(
  rootDir: string,
  staged: boolean,
): { readonly check: CheckResult; readonly accounting?: GuardrailsSecretsAccounting } {
  let findings: readonly SecretFinding[];
  let accounting: GuardrailsSecretsAccounting;
  let incomplete: boolean;
  try {
    const scan = scanSecrets(rootDir, staged ? { staged: true } : {});
    findings = scan.findings;
    incomplete = secretsScanIncomplete(scan);
    accounting = {
      total: scan.filesScanned + scan.filesSkipped,
      checked: scan.filesScanned,
      skipped: scan.filesSkipped,
      skippedByReason: scan.skippedByReason,
    };
  } catch (err: unknown) {
    return {
      check: result(SECRETS, "fail", `sovereign-repo-guardrails secret scan could not run: ${errorMessage(err)}`, {
        remediation: "Run the audit inside a git work tree, or drop --staged to scan tracked files.",
      }),
    };
  }
  const scope = staged ? "staged" : "tracked or listed";
  const skipNote = accounting.skipped > 0
    ? ` (${String(accounting.skipped)} skipped${formatSkipBreakdown(accounting.skippedByReason)})`
    : "";
  if (findings.length > 0) {
    const listed = listLimited(findings.map((f) => `${f.file}:${String(f.line)} (${f.kind})`));
    return {
      accounting,
      check: result(SECRETS, "fail", `sovereign-repo-guardrails found ${String(findings.length)} credential-shaped line(s) across ${String(accounting.checked)} of ${String(accounting.total)} ${scope} file(s)${skipNote}: ${listed}.`, {
        ...(findings[0] !== undefined ? { path: findings[0].file } : {}),
        remediation:
          "Remove and rotate the credential, or waive a false positive with a guardrails:allow marker or a reasoned 'secret-scan: allow <reason>' comment.",
      }),
    };
  }
  if (incomplete) {
    return {
      accounting,
      check: result(
        SECRETS,
        "fail",
        `sovereign-repo-guardrails secret scan was incomplete: checked ${String(accounting.checked)} of ${String(accounting.total)} ${scope} file(s)${skipNote}.`,
        {
          remediation: "Fix unreadable permissions or split/exclude oversized text files so every candidate file can be scanned for secrets.",
        },
      ),
    };
  }
  return {
    accounting,
    check: result(
      SECRETS,
      "pass",
      `sovereign-repo-guardrails found no credential-shaped text in ${String(accounting.checked)} of ${String(accounting.total)} ${scope} file(s)${skipNote}.`,
    ),
  };
}

/** Skip reasons that leave a guardrails secret scan incomplete ("oversized" covers older accounting shapes). */
function hasIncompleteSkip(skippedByReason: Readonly<Record<string, number>>): boolean {
  return ["unreadable", "too-large", "oversized"].some((reason) => (skippedByReason[reason] ?? 0) > 0);
}

function secretsScanIncomplete(scan: ReturnType<typeof scanSecrets>): boolean {
  if (scan.complete === false) return true;
  if (isScanIncomplete(scan)) return true;
  return (scan.incompleteFiles ?? []).length > 0 || hasIncompleteSkip(scan.skippedByReason);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectExportTargets(value: unknown, out: string[]): void {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) collectExportTargets(v, out);
  else if (isRecord(value)) for (const v of Object.values(value)) collectExportTargets(v, out);
}

function readPackageManifest(rootDir: string, maxFileBytes: number): Record<string, unknown> | null {
  const read = readRepoFileBounded(rootDir, "package.json", maxFileBytes);
  if (!read.exists || read.content === null) return null;
  try {
    const parsed: unknown = JSON.parse(read.content);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Map a published entry (`./dist/cli.js`) to its source file (`src/cli.ts`) when that exists. */
function sourceCandidates(rootDir: string, target: string): string[] {
  const rel = target.replace(/^\.\//, "").split("\\").join("/");
  const candidates = [rel];
  const m = /^(?:\.\/)?(?:dist|build|lib|out)\/(.+)\.(?:js|mjs|cjs)$/.exec(rel);
  if (m?.[1] !== undefined) candidates.push(`src/${m[1]}.ts`, `src/${m[1]}.tsx`, `${m[1]}.ts`);
  return candidates.filter((c) => fs.existsSync(path.join(rootDir, c)) && fs.statSync(path.join(rootDir, c)).isFile());
}

/** Public entry points (package exports, main, bin, and src/index|bin sources) exempt from the unused-export check. */
export function guardrailsEntryPoints(rootDir: string, maxFileBytes: number): string[] {
  const pkg = readPackageManifest(rootDir, maxFileBytes);
  const targets: string[] = ["src/index.ts", "src/bin.ts", "src/cli.ts"];
  if (pkg !== null) {
    collectExportTargets(pkg["exports"], targets);
    collectExportTargets(pkg["main"], targets);
    collectExportTargets(pkg["bin"], targets);
  }
  const found = new Set(targets.flatMap((t) => sourceCandidates(rootDir, t)));
  return [...found].sort();
}

function hasSourceDir(rootDir: string): boolean {
  const src = path.join(rootDir, "src");
  return fs.existsSync(src) && fs.statSync(src).isDirectory();
}

function deadExportsCheck(rootDir: string, maxFileBytes: number): CheckResult {
  if (!hasSourceDir(rootDir)) return result(DEAD_EXPORTS, "skip", "No src/ directory, so the guardrails unused-export check does not apply.");
  let dead: readonly DeadExport[];
  try {
    dead = findDeadExports(rootDir, { entryPoints: guardrailsEntryPoints(rootDir, maxFileBytes) });
  } catch (err: unknown) {
    return deadExportsError(err);
  }
  const unused = dead.filter((d) => d.category === "unused");
  const advisory = dead.length - unused.length;
  const note = advisory > 0 ? ` ${String(advisory)} advisory finding(s) (tests-only, own-file-only, command-only) are listed by sovereign-repo-guardrails dead-exports but do not fail it.` : "";
  if (unused.length === 0) {
    return result(DEAD_EXPORTS, "pass", `sovereign-repo-guardrails found no unused exports in src/.${note}`);
  }
  const listed = listLimited(unused.map((d) => `${d.file}:${String(d.line)} ${d.name}`));
  return result(DEAD_EXPORTS, "fail", `sovereign-repo-guardrails found ${String(unused.length)} unused export(s): ${listed}.${note}`, {
    ...(unused[0] !== undefined ? { path: unused[0].file } : {}),
    remediation: "Remove the unused export, stop exporting it, or add it to a public entry point.",
  });
}

/**
 * Map a thrown dead-exports error. A missing TypeScript compiler API is the one
 * documented skip; every other failure (unreadable directories, missing tracked
 * source files, git ls-files errors) means the check did not see every file, so it fails closed.
 */
function deadExportsError(err: unknown): CheckResult {
  const message = errorMessage(err);
  if (message.includes("needs TypeScript") || message.includes("needs the TypeScript compiler API")) {
    return result(DEAD_EXPORTS, "skip", `sovereign-repo-guardrails dead-exports could not run: ${message}`);
  }
  return result(DEAD_EXPORTS, "fail", `sovereign-repo-guardrails dead-exports could not complete: ${message}`, {
    remediation: "Fix unreadable directories or missing, unreadable tracked source files so the unused-export check can inspect every source file.",
  });
}

function npmAuditCheck(rootDir: string, runner: AuditRunner | undefined): CheckResult {
  let entries;
  try {
    entries = auditDependencies(rootDir, runner !== undefined ? { runner } : {});
  } catch (err: unknown) {
    return result(NPM_AUDIT, "skip", `sovereign-repo-guardrails npm audit could not run: ${errorMessage(err)}`);
  }
  if (entries.length === 0) return result(NPM_AUDIT, "skip", "No package-lock.json found, so the guardrails npm audit does not apply.");
  const unavailable = entries.filter((e) => e.status === "unavailable");
  if (unavailable.length > 0) {
    const reasons = listLimited(unavailable.map((e) => `${e.directory}: ${e.status === "unavailable" ? e.reason : ""}`));
    return result(NPM_AUDIT, "warn", `sovereign-repo-guardrails npm audit was unavailable (${reasons}).`, {
      remediation: "Make sure npm can reach the registry (npm audit needs network access), then re-run the audit.",
    });
  }
  const blocking = advisoriesAtOrAbove(entries, "high");
  const total = entries.reduce((n, e) => n + e.advisories.length, 0);
  if (blocking.length === 0) {
    return result(NPM_AUDIT, "pass", `sovereign-repo-guardrails npm audit found no high or critical advisories (${String(total)} lower-severity advisory(ies)).`);
  }
  const listed = listLimited(blocking.map((a) => `${a.name} (${a.severity})`));
  return result(NPM_AUDIT, "fail", `sovereign-repo-guardrails npm audit found ${String(blocking.length)} high or critical advisory(ies): ${listed}.`, {
    path: "package-lock.json",
    remediation: "Upgrade or replace the vulnerable dependencies, then re-run npm audit.",
  });
}

function ratchetCheck(rootDir: string): CheckResult {
  const file = path.join(rootDir, GUARDRAILS_BASELINE_FILE);
  if (!fs.existsSync(file)) {
    return result(RATCHET, "skip", `No ${GUARDRAILS_BASELINE_FILE}, so the guardrails smell ratchet does not apply.`);
  }
  if (!hasSourceDir(rootDir)) return result(RATCHET, "skip", `${GUARDRAILS_BASELINE_FILE} exists but there is no src/ directory to measure.`);
  try {
    const baseline = readBaseline(file);
    if (baseline === null) return result(RATCHET, "skip", `${GUARDRAILS_BASELINE_FILE} could not be read.`);
    return compareMeasuredRatchet(rootDir, baseline);
  } catch (err: unknown) {
    return result(RATCHET, "fail", `${GUARDRAILS_BASELINE_FILE} is invalid or unreadable: ${errorMessage(err)}`, {
      path: GUARDRAILS_BASELINE_FILE,
      remediation: "Regenerate the baseline with sovereign-repo-guardrails ratchet --update.",
    });
  }
}

/** Measure the project, fail closed when fewer source files were measured than expected, then compare to the baseline. */
function compareMeasuredRatchet(rootDir: string, baseline: NonNullable<ReturnType<typeof readBaseline>>): CheckResult {
  const measured = measureProject(rootDir);
  if (measured.filesChecked !== measured.filesExpected) {
    return result(
      RATCHET,
      "fail",
      `sovereign-repo-guardrails ratchet measured ${String(measured.filesChecked)} of ${String(measured.filesExpected)} source file(s), so the smell counts are incomplete.`,
      {
        path: GUARDRAILS_BASELINE_FILE,
        remediation: "Fix missing or unreadable tracked source files so the ratchet measures every source file.",
      },
    );
  }
  const comparison = compareToBaseline(baseline, measured.totals);
  if (comparison.regressions.length === 0) {
    return result(RATCHET, "pass", `Guardrails smell counts held or improved against ${GUARDRAILS_BASELINE_FILE}.`, { path: GUARDRAILS_BASELINE_FILE });
  }
  const listed = listLimited(comparison.regressions.map((c) => `${c.rule} ${String(c.baseline)} -> ${String(c.current)}`));
  return result(RATCHET, "fail", `Guardrails smell counts regressed against ${GUARDRAILS_BASELINE_FILE}: ${listed}.`, {
    path: GUARDRAILS_BASELINE_FILE,
    remediation: "Fix the new smells, or re-baseline intentionally with sovereign-repo-guardrails ratchet --update.",
  });
}

/** Output of running composed guardrails checks along with secret-scan file accounting. */
export interface GuardrailsAuditOutput {
  readonly checks: CheckResult[];
  readonly secretsAccounting?: GuardrailsSecretsAccounting;
}

/** Run the composed sovereign-repo-guardrails checks and return file accounting. */
export function runGuardrailsAudit(
  rootDir: string,
  maxFileBytes: number,
  options: GuardrailsCheckOptions = {},
): GuardrailsAuditOutput {
  if (options.disabled === true) {
    return {
      checks: ALL_SPECS.map((spec) => result(spec, "skip", "Guardrails checks disabled with --no-guardrails.")),
    };
  }
  const secretsOut = secretsCheckWithAccounting(rootDir, options.staged === true);
  return {
    checks: [
      secretsOut.check,
      deadExportsCheck(rootDir, maxFileBytes),
      options.offline === true ? result(NPM_AUDIT, "skip", "Skipped npm audit because --offline was set (zero network calls).") : npmAuditCheck(rootDir, options.auditRunner),
      ratchetCheck(rootDir),
    ],
    ...(secretsOut.accounting !== undefined ? { secretsAccounting: secretsOut.accounting } : {}),
  };
}

/** Run the composed sovereign-repo-guardrails checks for one repository. */
export function runGuardrailsChecks(
  rootDir: string,
  maxFileBytes: number,
  options: GuardrailsCheckOptions = {},
): CheckResult[] {
  return runGuardrailsAudit(rootDir, maxFileBytes, options).checks;
}
