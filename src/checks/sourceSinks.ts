/**
 * Deterministic source-level security checks for shell injection (FM-010)
 * and prototype pollution (FM-014). Unreadable, escaping, or truncated
 * source files fail closed instead of being skipped.
 *
 * @packageDocumentation
 */

import { findPrototypePollutionSinks } from "../analyzer/prototypePollutionScan.js";
import type { FailureModeHit } from "../analyzer/failOpenScan.js";
import { findShellInjectionSinks } from "../analyzer/shellInjectionScan.js";
import { tokenizeTs } from "../analyzer/tokenizer.js";
import { readRepoFileBounded } from "../fsSafe.js";
import type { CheckResult } from "../types.js";
import type { CheckContext } from "./docs.js";

const SRC_CODE_RE = /^src\/.*\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const DTS_RE = /\.d\.[cm]?ts$/;
const TEST_FILE_RE = /(?:^(?:test|tests|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$)/;
const MAX_DISPLAY_HITS = 5;

type LexResult = ReturnType<typeof tokenizeTs>;

interface SourceUnit {
  readonly file: string;
  readonly source: string;
  readonly lex: LexResult;
}

interface FileHit {
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

interface LoadedSources {
  readonly units: readonly SourceUnit[];
  readonly unreadable: readonly string[];
}

interface SinkCheckSpec {
  readonly id: string;
  readonly passMessage: string;
  readonly failLabel: string;
  readonly remediation: string;
  readonly scan: (unit: SourceUnit) => readonly FailureModeHit[];
}

const SHELL_SPEC: SinkCheckSpec = {
  id: "security.shell-injection",
  passMessage:
    "No dynamic exec/execSync command strings or shell-enabled spawn/execFile/fork calls detected in src/.",
  failLabel: "shell-injection sink(s)",
  remediation:
    "Use execFile/spawn with an argument array and shell: false, keep command strings static, or document a reviewed exception with // shell-injection-ok: <reason> (see docs/FAILURE_MODES.md FM-010).",
  scan: (u) => findShellInjectionSinks(u.source, u.lex.tokens, u.lex.comments),
};

const PROTOTYPE_SPEC: SinkCheckSpec = {
  id: "security.prototype-pollution",
  passMessage: "No unguarded dynamic property writes or Object.prototype/__proto__ mutations detected in src/.",
  failLabel: "prototype-pollution sink(s)",
  remediation:
    "Skip __proto__, constructor, and prototype keys, write into Object.create(null) or a Map, copy only allowlisted keys, or document a reviewed exception with // prototype-pollution-ok: <reason> (see docs/FAILURE_MODES.md FM-014).",
  scan: (u) => findPrototypePollutionSinks(u.source, u.lex.tokens, u.lex.comments),
};

/** Run the FM-010 and FM-014 source sink checks. */
export function runSourceSinkChecks(ctx: CheckContext): CheckResult[] {
  const loaded = loadSources(ctx);
  return [buildSinkCheck(loaded, SHELL_SPEC), buildSinkCheck(loaded, PROTOTYPE_SPEC)];
}

function loadSources(ctx: CheckContext): LoadedSources {
  const files = ctx.files.filter((f) => SRC_CODE_RE.test(f) && !DTS_RE.test(f) && !TEST_FILE_RE.test(f)).sort();
  const units: SourceUnit[] = [];
  const unreadable: string[] = [];
  for (const file of files) {
    const read = readRepoFileBounded(ctx.rootDir, file, ctx.maxFileBytes);
    if (read.content === null || read.truncated) {
      unreadable.push(read.truncated ? `${file} (truncated)` : `${file} (unreadable)`);
      continue;
    }
    units.push({ file, source: read.content, lex: tokenizeTs(read.content) });
  }
  return { units, unreadable };
}

function buildSinkCheck(loaded: LoadedSources, spec: SinkCheckSpec): CheckResult {
  if (loaded.unreadable.length > 0) return incompleteScanResult(loaded, spec);
  if (loaded.units.length === 0) {
    return { id: spec.id, category: "security", status: "skip", severity: "info", message: "No TS/JS source files found under src/." };
  }
  const hits = collectHits(loaded, spec);
  if (hits.length === 0) {
    return { id: spec.id, category: "security", status: "pass", severity: "info", message: spec.passMessage };
  }
  return {
    id: spec.id,
    category: "security",
    status: "fail",
    severity: "error",
    ...(hits[0] !== undefined ? { path: hits[0].file } : {}),
    message: `Found ${String(hits.length)} ${spec.failLabel}: ${formatHits(hits)}.`,
    remediation: spec.remediation,
  };
}

function incompleteScanResult(loaded: LoadedSources, spec: SinkCheckSpec): CheckResult {
  const shown = loaded.unreadable.slice(0, MAX_DISPLAY_HITS).join(", ");
  return {
    id: spec.id,
    category: "security",
    status: "fail",
    severity: "error",
    path: loaded.unreadable[0]?.split(" ")[0] ?? "src",
    message: `Cannot scan ${String(loaded.unreadable.length)} source file(s), failing closed: ${shown}.`,
    remediation: "Make every src/ source file readable and no larger than maxFileBytes so the scan is complete.",
  };
}

function collectHits(loaded: LoadedSources, spec: SinkCheckSpec): FileHit[] {
  const hits: FileHit[] = [];
  for (const u of loaded.units) {
    for (const h of spec.scan(u)) hits.push({ file: u.file, line: h.line, detail: h.detail });
  }
  return hits;
}

function formatHits(hits: readonly FileHit[]): string {
  return hits
    .slice(0, MAX_DISPLAY_HITS)
    .map((h) => `${h.file}:${String(h.line)} (${h.detail})`)
    .join("; ");
}
