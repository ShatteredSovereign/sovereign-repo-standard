/**
 * sovereign-repo-standard public library entry point.
 *
 * @packageDocumentation
 */

export { analyzeImportGraph, analyzeTsFile, extractRelativeImports, tokenizeTs } from "./analyzer/index.js";
export type { AnalyzedFile, CommentSpan, ImportGraphResult, Token, TokenizeResult, TokenKind } from "./analyzer/index.js";
export { auditRepo, TOOL_VERSION } from "./audit.js";
export { PUBLIC_REPO_CHECKLIST } from "./checklist.js";
export { checkForUpdate, compareSemver } from "./checkUpdate.js";
export type { CheckUpdateOptions, FetchLike } from "./checkUpdate.js";
export { CONFIG_FILE_NAME, DEFAULT_THRESHOLDS, loadThresholds } from "./config.js";
export { hintForUnknownCommand, hintForUnsupportedTargetPath } from "./crossHints.js";
export { buildFeedbackDraft, ISSUE_TEMPLATES, redactText, REPO_URL } from "./feedback.js";
export type { FeedbackInput, RedactionResult } from "./feedback.js";
export { formatReport } from "./format.js";
export type { ReportFormat } from "./format.js";
export { buildPrGateWorkflow, formatPrGateMarkdown } from "./prGate.js";
export {
  buildRatchetBaseline,
  evaluateRatchet,
  RATCHET_FILE_NAME,
  writeRatchetBaseline,
} from "./ratchet.js";
export type { RatchetInitResult } from "./ratchet.js";
export { scaffoldRepo } from "./scaffold.js";
export type {
  ArchitectureSummary,
  ArchitectureThresholds,
  AuditOptions,
  AuditReport,
  AuditSummary,
  CheckCategory,
  CheckResult,
  CheckSeverity,
  CheckStatus,
  CheckUpdateResult,
  ChecklistItem,
  FeedbackDraft,
  FeedbackType,
  FileMetricSummary,
  FunctionMetric,
  GhCommandRunner,
  RatchetBaseline,
  RatchetDelta,
  RatchetEvaluation,
  ScaffoldFileAction,
  ScaffoldOptions,
  ScaffoldResult,
  StandardConfig,
  ThresholdPair,
} from "./types.js";
