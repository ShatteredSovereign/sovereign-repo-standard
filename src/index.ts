/**
 * sovereign-repo-standard public library entry point.
 *
 * @packageDocumentation
 */

export { auditRepo, TOOL_VERSION } from "./audit.js";
export { PUBLIC_REPO_CHECKLIST } from "./checklist.js";
export { checkForUpdate, compareSemver } from "./checkUpdate.js";
export type { CheckUpdateOptions, FetchLike } from "./checkUpdate.js";
export { hintForUnknownCommand, hintForUnsupportedTargetPath } from "./crossHints.js";
export { buildFeedbackDraft, ISSUE_TEMPLATES, redactText, REPO_URL } from "./feedback.js";
export type { FeedbackInput, RedactionResult } from "./feedback.js";
export { formatReport } from "./format.js";
export type { ReportFormat } from "./format.js";
export { scaffoldRepo } from "./scaffold.js";
export type {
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
  GhCommandRunner,
  ScaffoldFileAction,
  ScaffoldOptions,
  ScaffoldResult,
} from "./types.js";
