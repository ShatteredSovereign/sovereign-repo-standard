/**
 * Fork-safe PR-gate workflow generator and rich GitHub PR Markdown formatter.
 *
 * @packageDocumentation
 */

import { formatScanAccountingLine } from "./scanAccounting.js";
import type { AuditReport, CheckStatus } from "./types.js";

const STATUS_BADGE: Record<CheckStatus, string> = {
  pass: "PASS",
  fail: "FAIL",
  warn: "WARN",
  skip: "SKIP",
};

/**
 * Generate a fork-safe, read-only GitHub Actions workflow (.github/workflows/pr-gate.yml)
 * combining sovereign-repo-guardrails and sovereign-repo-standard with zero secrets.
 */
export function buildPrGateWorkflow(): string {
  return `name: PR Gate

on:
  pull_request:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  deterministic-gate:
    name: Sovereign Deterministic PR Gate
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run verify
      - name: Run sovereign-repo-guardrails
        run: npx --yes sovereign-repo-guardrails@latest check .
      - name: Run sovereign-repo-standard PR gate
        run: npx --yes sovereign-repo-standard@latest pr-gate . --strict >> "$GITHUB_STEP_SUMMARY"
`;
}

/** Format an AuditReport as a scannable GitHub PR comment / step summary in Markdown. */
export function formatPrGateMarkdown(report: AuditReport): string {
  const lines: string[] = [];
  const verdict = report.passed ? "PASS" : "FAIL";
  lines.push(`# Repository Standard Audit: ${report.targetName}`);
  lines.push("");
  lines.push(`- **Result:** ${verdict} (${String(report.summary.score)}/100)`);
  lines.push(
    `- **Counts:** ${String(report.summary.passed)} passed, ${String(report.summary.failed)} failed, ${String(report.summary.warnings)} warnings, ${String(report.summary.skipped)} skipped`,
  );

  if (report.scanAccounting !== undefined) {
    lines.push(`- **Files:** ${formatScanAccountingLine(report.scanAccounting)}`);
  }
  appendMetricsSection(lines, report);
  appendRatchetSection(lines, report);
  appendChecksTable(lines, report);
  return lines.join("\n") + "\n";
}

function appendMetricsSection(lines: string[], report: AuditReport): void {
  const m = report.metrics;
  if (m === undefined || m.filesAnalyzed === 0) return;
  lines.push("");
  lines.push("## Architecture & Complexity");
  lines.push("");
  lines.push(
    `- **Analyzed:** ${String(m.filesAnalyzed)} files, ${String(m.functionsAnalyzed)} functions | **Total cognitive:** ${String(m.totalCognitive)} (worst file: ${String(m.maxFileCognitive)})`,
  );
  lines.push(
    `- **Peaks:** file LOC ${String(m.maxFileLoc)} | fn LOC ${String(m.maxFunctionLoc)} | params ${String(m.maxParams)} | nesting ${String(m.maxNestingDepth)} | cyclomatic ${String(m.maxCyclomatic)} | cognitive ${String(m.maxCognitive)} | fan-out ${String(m.maxFanOut)}`,
  );
  if (m.hotspots.length === 0) return;
  lines.push("");
  lines.push("| Hotspot Function | Location | LOC | Nesting | Cyclomatic | Cognitive |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: |");
  for (const fn of m.hotspots.slice(0, 5)) {
    lines.push(
      `| \`${fn.name}\` | \`${fn.file}:${String(fn.line)}\` | ${String(fn.loc)} | ${String(fn.maxNesting)} | ${String(fn.cyclomatic)} | ${String(fn.cognitive)} |`,
    );
  }
}

function appendRatchetSection(lines: string[], report: AuditReport): void {
  const r = report.ratchet;
  if (r === undefined) return;
  lines.push("");
  lines.push(`## Code Ratchet (${r.passed ? "PASS" : "REGRESSION"})`);
  lines.push("");
  lines.push("| Metric | Baseline | Current | Status |");
  lines.push("| --- | ---: | ---: | --- |");
  for (const d of r.deltas) {
    const status = d.regressed ? "REGRESSED" : "OK";
    lines.push(`| \`${d.metric}\` | ${String(d.baseline)} | ${String(d.current)} | ${status} |`);
  }
}

function appendChecksTable(lines: string[], report: AuditReport): void {
  lines.push("");
  lines.push("| Status | Check | Path | Message |");
  lines.push("| --- | --- | --- | --- |");
  for (const c of report.checks) {
    const p = c.path ?? "-";
    const safeMsg = c.message.replace(/\|/g, "\\|");
    lines.push(`| ${STATUS_BADGE[c.status]} | \`${c.id}\` | \`${p}\` | ${safeMsg} |`);
  }
}
