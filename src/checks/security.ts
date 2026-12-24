/**
 * Deterministic zero-LLM security check suite: invisible Unicode / Trojan Source,
 * prompt-injection / AI-reviewer hijack, and source/test sabotage patterns.
 *
 * @packageDocumentation
 */

import { scanRepoSecurity } from "../analyzer/securityScan.js";
import type { CheckResult, SecurityConfig, SecurityFinding } from "../types.js";
import type { CheckContext } from "./docs.js";

/** Run all deterministic zero-LLM security checks across the repository. */
export function runSecurityChecks(ctx: CheckContext, config: SecurityConfig): CheckResult[] {
  const result = scanRepoSecurity(ctx.rootDir, ctx.files, {
    maxFileBytes: ctx.maxFileBytes,
    config,
  });

  return [
    buildInvisibleUnicodeCheck(result.invisibleUnicodeFindings, result.filesScanned),
    buildPromptInjectionCheck(result.promptInjectionFindings, result.filesScanned),
    buildSabotageCheck(result.sabotageFindings),
  ];
}

function buildInvisibleUnicodeCheck(
  findings: readonly SecurityFinding[],
  filesScanned: number,
): CheckResult {
  if (findings.length === 0) {
    return {
      id: "security.invisible-unicode",
      category: "security",
      status: "pass",
      severity: "info",
      message: `No Trojan Source bidi overrides, Unicode tag-block chars, or invisible zero-width chars across ${String(filesScanned)} files.`,
    };
  }
  const sample = formatFindingsSample(findings);
  return {
    id: "security.invisible-unicode",
    category: "security",
    status: "fail",
    severity: "error",
    ...(findings[0]?.file !== undefined ? { path: findings[0].file } : {}),
    message: `Invisible/Trojan Source Unicode detected (${String(findings.length)}): ${sample}.`,
    remediation: "Strip bidirectional overrides, Unicode tag-block characters, and hidden zero-width characters from source and docs.",
  };
}

function buildPromptInjectionCheck(
  findings: readonly SecurityFinding[],
  filesScanned: number,
): CheckResult {
  if (findings.length === 0) {
    return {
      id: "security.prompt-injection",
      category: "security",
      status: "pass",
      severity: "info",
      message: `No prompt-injection or AI-reviewer hijack patterns detected across ${String(filesScanned)} files.`,
    };
  }
  const sample = formatFindingsSample(findings);
  return {
    id: "security.prompt-injection",
    category: "security",
    status: "fail",
    severity: "error",
    ...(findings[0]?.file !== undefined ? { path: findings[0].file } : {}),
    message: `Prompt-injection / reviewer-hijack signal(s) detected (${String(findings.length)}): ${sample}.`,
    remediation: "Remove hidden instructions, fake system delimiters, or reviewer-override directives from comments, docs, and strings.",
  };
}

function buildSabotageCheck(findings: readonly SecurityFinding[]): CheckResult {
  if (findings.length === 0) {
    return {
      id: "security.sabotage-patterns",
      category: "security",
      status: "pass",
      severity: "info",
      message: "No skipped tests, @ts-ignore/@ts-nocheck, unjustified eslint-disable, high-entropy blobs, or unexpected eval/child_process calls found.",
    };
  }
  const hasError = findings.some((f) => f.severity === "error");
  const sample = formatFindingsSample(findings);
  return {
    id: "security.sabotage-patterns",
    category: "security",
    status: hasError ? "fail" : "warn",
    severity: hasError ? "error" : "warn",
    ...(findings[0]?.file !== undefined ? { path: findings[0].file } : {}),
    message: `Sabotage / anti-review pattern(s) detected (${String(findings.length)}): ${sample}.`,
    remediation: "Remove .skip tests, @ts-ignore, high-entropy obfuscated payloads, or document legitimate child_process usage in sovereign-standard.json.",
  };
}

function formatFindingsSample(findings: readonly SecurityFinding[]): string {
  return findings
    .slice(0, 3)
    .map((f) => `${f.file ?? "<text>"}:${String(f.line)} (${f.signal})`)
    .join("; ");
}
