/**
 * sovereign-repo-standard public library entry point.
 *
 * @packageDocumentation
 */

export {
  analyzeDesignFile,
  analyzeImportGraph,
  analyzeTsFile,
  extractRelativeImports,
  findFailOpenCatches,
  findUnsafeGitLsFiles,
  normalizeForInjectionScan,
  scanInvisibleUnicode,
  scanPromptInjectionText,
  scanRepoSecurity,
  scanSourceSabotage,
  scanUntrustedText,
  tokenizeTs,
} from "./analyzer/index.js";
export type {
  AnalyzedFile,
  ApiLeakageIssue,
  CommentSpan,
  DesignFileSummary,
  FailureModeHit,
  ImportGraphResult,
  InvisibleUnicodeResult,
  PassthroughWrapper,
  PromptInjectionScanResult,
  SabotageScanOptions,
  Token,
  TokenizeResult,
  TokenKind,
} from "./analyzer/index.js";
export { auditRepo, TOOL_VERSION } from "./audit.js";
export { PUBLIC_REPO_CHECKLIST } from "./checklist.js";
export { checkForUpdate, compareSemver } from "./checkUpdate.js";
export {
  applyUpdate,
  classifyInstallPath,
  detectInstallMode,
  detectLocalPackageManager,
  isGlobalInstall,
  spawnTarget,
  upgradeCommandFor,
} from "./selfUpdate.js";
export type {
  ApplyUpdateOptions,
  CommandRunner,
  InstallDetectInput,
  InstallMode,
  PackageManager,
  UpdateOutcome,
} from "./selfUpdate.js";
export {
  BUILD_AGE_HINT_DAYS,
  buildAgeDays,
  buildAgeHintLine,
  isAgeHintSuppressed,
  parseIsoDateUtc,
  TOOL_RELEASE_DATE,
} from "./updateNotice.js";
export type { BuildAgeHintInput } from "./updateNotice.js";
export type { CheckUpdateOptions, FetchLike } from "./checkUpdate.js";
export {
  CONFIG_FILE_NAME,
  DEFAULT_DESIGN_CONFIG,
  DEFAULT_SECURITY_CONFIG,
  DEFAULT_THRESHOLDS,
  loadStandardConfig,
  loadThresholds,
} from "./config.js";
export type { ResolvedStandardConfig } from "./config.js";
export { hintForUnknownCommand, hintForUnsupportedTargetPath } from "./crossHints.js";
export { buildFeedbackDraft, ISSUE_TEMPLATES, redactText, REPO_URL } from "./feedback.js";
export type { FeedbackInput, RedactionResult } from "./feedback.js";
export { formatReport } from "./format.js";
export {
  evaluateScanCompleteness,
  formatScanAccountingLine,
  listGitTrackedFiles,
  reconcileScanAccounting,
} from "./scanAccounting.js";
export type { ReconcileScanInput } from "./scanAccounting.js";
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
  DesignConfig,
  FeedbackDraft,
  FeedbackType,
  FileMetricSummary,
  FunctionMetric,
  GhCommandRunner,
  GitFilesRunner,
  GuardrailsSecretsAccounting,
  RatchetBaseline,
  RatchetDelta,
  RatchetEvaluation,
  RepoSecurityScanResult,
  ScaffoldFileAction,
  ScaffoldOptions,
  ScaffoldResult,
  ScanAccounting,
  ScanUntrustedTextOptions,
  StageScanAccounting,
  SecurityConfig,
  SecurityFinding,
  SecurityFindingCategory,
  SecurityScanOptions,
  StandardConfig,
  ThresholdPair,
  UntrustedTextScanResult,
} from "./types.js";
