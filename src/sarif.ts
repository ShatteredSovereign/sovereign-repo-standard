/**
 * Deterministic SARIF 2.1.0 formatter and atomic writer for GitHub Code Scanning.
 *
 * @packageDocumentation
 */

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { REPO_URL } from "./feedback.js";
import type { AuditReport, CheckResult } from "./types.js";

/** Official SARIF 2.1.0 JSON schema URI. */
export const SARIF_SCHEMA_URI =
  "https://json.schemastore.org/sarif-2.1.0.json";

/** SARIF 2.1.0 severity level. */
export type SarifLevel = "error" | "warning" | "note";

/** SARIF 2.1.0 rule descriptor. */
export interface SarifRule {
  readonly id: string;
  readonly name: string;
  readonly shortDescription: { readonly text: string };
  readonly defaultConfiguration: { readonly level: SarifLevel };
  readonly help?: { readonly text: string };
  readonly properties: { readonly category: string };
}

/** SARIF 2.1.0 physical location. */
export interface SarifLocation {
  readonly physicalLocation: {
    readonly artifactLocation: { readonly uri: string };
    readonly region?: { readonly startLine: number };
  };
}

/** SARIF 2.1.0 single result record. */
export interface SarifResult {
  readonly ruleId: string;
  readonly level: SarifLevel;
  readonly message: { readonly text: string };
  readonly locations?: readonly SarifLocation[];
}

/** SARIF 2.1.0 run object. */
export interface SarifRun {
  readonly tool: {
    readonly driver: {
      readonly name: string;
      readonly version: string;
      readonly informationUri: string;
      readonly rules: readonly SarifRule[];
    };
  };
  readonly results: readonly SarifResult[];
}

/** Top-level SARIF 2.1.0 log object. */
export interface SarifLog {
  readonly $schema: string;
  readonly version: "2.1.0";
  readonly runs: readonly [SarifRun];
}

/** Build a structured SARIF 2.1.0 log object from an AuditReport. */
export function buildSarifLog(report: AuditReport): SarifLog {
  const rules = buildRules(report.checks);
  const results = report.checks
    .filter((check) => check.status === "fail" || check.status === "warn")
    .map(buildResult);

  return {
    $schema: SARIF_SCHEMA_URI,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "sovereign-repo-standard",
            version: report.toolVersion,
            informationUri: REPO_URL,
            rules,
          },
        },
        results,
      },
    ],
  };
}

/** Format an AuditReport as pretty-printed SARIF 2.1.0 JSON. */
export function formatSarif(report: AuditReport): string {
  return JSON.stringify(buildSarifLog(report), null, 2) + "\n";
}

/** Write SARIF JSON atomically via temp file and rename (FM-006). */
export function writeSarifFileAtomic(outputPath: string, report: AuditReport): string {
  const resolved = path.resolve(outputPath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = path.join(
    dir,
    `.${path.basename(resolved)}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  const payload = formatSarif(report);
  try {
    fs.writeFileSync(tempPath, payload, "utf8");
    fs.renameSync(tempPath, resolved);
  } catch (err: unknown) {
    cleanupTempFile(tempPath);
    throw err;
  }
  return resolved;
}

function buildRules(checks: readonly CheckResult[]): SarifRule[] {
  const byId = new Map<string, SarifRule>();
  for (const check of checks) {
    if (byId.has(check.id)) continue;
    byId.set(check.id, {
      id: check.id,
      name: check.id,
      shortDescription: { text: `${check.category}: ${check.id}` },
      defaultConfiguration: { level: mapSeverityToLevel(check) },
      ...(check.remediation !== undefined ? { help: { text: check.remediation } } : {}),
      properties: { category: check.category },
    });
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function buildResult(check: CheckResult): SarifResult {
  const text = check.remediation !== undefined
    ? `${check.message} Remediation: ${check.remediation}`
    : check.message;
  const location = extractLocation(check);
  return {
    ruleId: check.id,
    level: check.status === "fail" ? "error" : "warning",
    message: { text },
    ...(location !== null ? { locations: [location] } : {}),
  };
}

function mapSeverityToLevel(check: CheckResult): SarifLevel {
  if (check.severity === "error") return "error";
  if (check.severity === "warn") return "warning";
  return "note";
}

function extractLocation(check: CheckResult): SarifLocation | null {
  if (check.path === undefined) return null;
  const parsed = splitPathAndLine(check.path);
  const normalized = normalizeSarifUri(parsed.filePath);
  if (normalized === null) return null;
  const line = parsed.line ?? extractLineFromMessage(normalized, check.message);
  return {
    physicalLocation: {
      artifactLocation: { uri: normalized },
      ...(line !== null ? { region: { startLine: line } } : {}),
    },
  };
}

function splitPathAndLine(rawPath: string): { readonly filePath: string; readonly line: number | null } {
  const match = /^(.+):(\d+)$/.exec(rawPath.trim());
  if (match?.[1] !== undefined && match[2] !== undefined) {
    const parsedLine = Number.parseInt(match[2], 10);
    return { filePath: match[1], line: parsedLine > 0 ? parsedLine : null };
  }
  return { filePath: rawPath.trim(), line: null };
}

function extractLineFromMessage(uri: string, message: string): number | null {
  const escaped = uri.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`${escaped}:(\\d+)`);
  const match = re.exec(message);
  if (match?.[1] === undefined) return null;
  const parsed = Number.parseInt(match[1], 10);
  return parsed > 0 ? parsed : null;
}

/** Normalize a repository-relative path to a clean POSIX SARIF artifact URI. */
export function normalizeSarifUri(rawPath: string): string | null {
  const posix = rawPath.split("\\").join("/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (posix.length === 0 || /^[A-Za-z]:\//.test(posix)) return null;
  const normalized = path.posix.normalize(posix);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    return null;
  }
  return normalized;
}

function cleanupTempFile(tempPath: string): void {
  try {
    fs.rmSync(tempPath, { force: true });
  } catch {
    // intentional-fallback: best-effort cleanup of failed atomic temp file
  }
}
