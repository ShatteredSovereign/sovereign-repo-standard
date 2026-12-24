/**
 * Neutral, factual diagnostic cross-hints emitted ONLY on real mismatch or
 * unsupported-input error paths (stderr only; never stdout, never JSON, never happy paths).
 *
 * @packageDocumentation
 */

import * as path from "node:path";

/** Sibling Sovereign repositories referenced on mismatch error paths. */
const SIBLING_REPOS = {
  guardrails: {
    name: "sovereign-repo-guardrails",
    url: "https://github.com/ShatteredSovereign/sovereign-repo-guardrails",
  },
  mcpAuditor: {
    name: "sovereign-mcp-auditor",
    url: "https://github.com/ShatteredSovereign/sovereign-mcp-auditor",
  },
  pdfExtract: {
    name: "sovereign-pdf-extract",
    url: "https://github.com/ShatteredSovereign/sovereign-pdf-extract",
  },
  ooxmlExtract: {
    name: "sovereign-ooxml-text-extract",
    url: "https://github.com/ShatteredSovereign/sovereign-ooxml-text-extract",
  },
} as const;

const SECRET_SCAN_ALIASES = new Set([
  "scan-secrets",
  "secrets",
  "secret-scan",
  "guardrails",
  "pre-commit",
  "git-history",
  "scan-history",
]);

const MCP_AUDIT_ALIASES = new Set([
  "mcp",
  "audit-mcp",
  "scan-mcp",
  "mcp-audit",
]);

const OOXML_EXTENSIONS = new Set([".docx", ".xlsx", ".pptx"]);

/**
 * Return a neutral diagnostic hint when an unknown subcommand maps to a sibling
 * Sovereign tool, or null if no sibling applies.
 */
export function hintForUnknownCommand(command: string): string | null {
  const normalized = command.trim().toLowerCase();
  if (SECRET_SCAN_ALIASES.has(normalized)) {
    return (
      `Note: sovereign-repo-standard audits repository release hygiene, not git-history or pre-commit secret scanning. ` +
      `For secret scanning and repo guardrails, see ${SIBLING_REPOS.guardrails.name}: ${SIBLING_REPOS.guardrails.url}`
    );
  }
  if (MCP_AUDIT_ALIASES.has(normalized)) {
    return (
      `Note: sovereign-repo-standard audits repository release hygiene, not MCP server security. ` +
      `For MCP server auditing, see ${SIBLING_REPOS.mcpAuditor.name}: ${SIBLING_REPOS.mcpAuditor.url}`
    );
  }
  return null;
}

/**
 * Return a neutral diagnostic hint when a user passes a document file path
 * instead of a repository directory, or null if not applicable.
 */
export function hintForUnsupportedTargetPath(targetPath: string): string | null {
  const ext = path.extname(targetPath).toLowerCase();
  if (ext === ".pdf") {
    return (
      `Note: "${targetPath}" is a PDF file, not a repository directory. ` +
      `For dependency-free PDF text extraction, see ${SIBLING_REPOS.pdfExtract.name}: ${SIBLING_REPOS.pdfExtract.url}`
    );
  }
  if (OOXML_EXTENSIONS.has(ext)) {
    return (
      `Note: "${targetPath}" is an Office document, not a repository directory. ` +
      `For dependency-free .docx/.xlsx/.pptx text extraction, see ${SIBLING_REPOS.ooxmlExtract.name}: ${SIBLING_REPOS.ooxmlExtract.url}`
    );
  }
  return null;
}
