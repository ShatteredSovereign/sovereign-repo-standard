/**
 * Deterministic human-readable, JSON, and Markdown formatters for audit reports.
 *
 * @packageDocumentation
 */

import { formatPrGateMarkdown } from "./prGate.js";
import { formatSarif, writeSarifFileAtomic } from "./sarif.js";
import { formatScanAccountingLine } from "./scanAccounting.js";
import type { AuditReport, CheckStatus } from "./types.js";

/** Supported output formats for audit reports. */
export type ReportFormat = "text" | "json" | "markdown" | "sarif";

const STATUS_BADGE: Record<CheckStatus, string> = {
  pass: "PASS",
  fail: "FAIL",
  warn: "WARN",
  skip: "SKIP",
};

/** Format an AuditReport deterministically in text, json, or markdown. */
export function formatReport(report: AuditReport, format: ReportFormat = "text"): string {
  if (format === "json") {
    return JSON.stringify(report, null, 2) + "\n";
  }
  if (format === "markdown") {
    return formatPrGateMarkdown(report);
  }
  if (format === "sarif") {
    return formatSarif(report);
  }
  return formatText(report);
}

function formatText(report: AuditReport): string {
  const lines: string[] = [];
  const verdict = report.passed ? "PASS" : "FAIL";
  lines.push(
    `sovereign-repo-standard audit: ${report.targetName} [${verdict}] (score: ${String(report.summary.score)}/100)`,
  );
  lines.push(
    `Summary: ${String(report.summary.passed)} passed, ${String(report.summary.failed)} failed, ${String(report.summary.warnings)} warnings, ${String(report.summary.skipped)} skipped`,
  );
  appendTextScanAccounting(lines, report);
  appendTextMetrics(lines, report);
  lines.push("");

  for (const check of report.checks) {
    const loc = check.path ? ` (${check.path})` : "";
    lines.push(`[${STATUS_BADGE[check.status]}] ${check.id}${loc}: ${check.message}`);
    if ((check.status === "fail" || check.status === "warn") && check.remediation) {
      lines.push(`       -> ${check.remediation}`);
    }
  }
  return lines.join("\n") + "\n";
}

function appendTextMetrics(lines: string[], report: AuditReport): void {
  const m = report.metrics;
  if (m === undefined || m.filesAnalyzed === 0) return;
  lines.push(
    `Architecture: ${String(m.filesAnalyzed)} files, ${String(m.functionsAnalyzed)} fns | max file LOC ${String(m.maxFileLoc)}, fn LOC ${String(m.maxFunctionLoc)}, nesting ${String(m.maxNestingDepth)}, cyclomatic ${String(m.maxCyclomatic)}, cognitive ${String(m.maxCognitive)} (total ${String(m.totalCognitive)})`,
  );
}

function appendTextScanAccounting(lines: string[], report: AuditReport): void {
  if (report.scanAccounting === undefined) return;
  lines.push(`Files: ${formatScanAccountingLine(report.scanAccounting)}`);
}

/** Re-export atomic SARIF writer so CLI handlers stay within module fan-out limits. */
export { writeSarifFileAtomic };
