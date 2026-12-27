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
export { computeChangelogDelta, changelogDeltaHasNotes, checkUpdateFromChangelog, latestChangelogVersion } from "./changelogDelta.js";
export type { ChangelogDelta } from "./changelogDelta.js";
export { formatChangelogDelta } from "./changelogFormat.js";
export type { ChangelogDeltaFormat, FormatChangelogDeltaOptions } from "./changelogFormat.js";
export { readLocalChangelogMarkdown, loadLocalChangelog } from "./changelogLoad.js";
export type { ChangelogLoadResult } from "./changelogLoad.js";
export { inspectSafeLocalPath } from "./safeLocalPath.js";
export type { SafeLocalPathResult } from "./safeLocalPath.js";
export {
  normalizeVersion,
  parseChangelogMarkdown,
  parseGitHubReleases,
} from "./changelogParse.js";
export type { ChangelogGroup, ChangelogRelease, GitHubReleaseLike } from "./changelogParse.js";
export {
  loadWhatsNewState,
  markVersionSeen,
  markVersionSeen as dismissWhatsNew,
  readLastSeenVersion,
  resolveWhatsNewStatePath,
  shouldShowWhatsNew,
  whatsNewFromVersion,
} from "./whatsNewState.js";
export type { WhatsNewStateFile } from "./whatsNewState.js";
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
export { evaluateConfiguredInputs } from "./checks/configuredInputs.js";
export { resolveScanScope } from "./scanScope.js";
export type { ResolvedScanScope, ScanScopeOverrides } from "./scanScope.js";
export {
  DEFAULT_SOURCE_ROOTS,
  isProductionSourceFile,
  isSafeRepoRelPath,
  normalizeRootList,
  parseRootFlag,
  selectProductionSourceFiles,
  toPosixRelPath,
} from "./sourceRoots.js";
export { measureTsErrors } from "./tsErrorScan.js";
export type { MeasureTsErrorsOptions, TsErrorSnapshot, TsErrorsByFile } from "./tsErrorScan.js";
export { collectPerFileRegressions, evaluateTsErrorRatchet, normalizeTsErrorsByFile } from "./tsErrorRatchet.js";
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
  readRatchetBaseline,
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
  TsErrorRatchetMode,
  UntrustedTextScanResult,
} from "./types.js";
export {
  buildSarifLog,
  formatSarif,
  normalizeSarifUri,
  SARIF_SCHEMA_URI,
  writeSarifFileAtomic,
} from "./sarif.js";
export type { SarifLevel, SarifLocation, SarifLog, SarifResult, SarifRule, SarifRun } from "./sarif.js";
export { listChangedFilesSinceBase, validateGitRef } from "./gitDiff.js";
export type { GitDiffRunner } from "./gitDiff.js";
export { loadTsconfigPaths, matchesTsconfigAlias, resolveTsconfigAlias } from "./analyzer/tsconfigPaths.js";
export type { PathAliasEntry, TsconfigPathConfig } from "./analyzer/tsconfigPaths.js";
export { findFloatingPromises, runTsTypeAwareChecks } from "./checks/tsTypeAware.js";
export type { FloatingPromiseFinding, TsTypeAwareContext } from "./checks/tsTypeAware.js";
export { runPackageExportsCheck } from "./checks/packageExports.js";
export type { PackageExportsManifest } from "./checks/packageExports.js";
