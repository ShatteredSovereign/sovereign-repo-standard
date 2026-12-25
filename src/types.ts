/**
 * Public type contracts for sovereign-repo-standard.
 *
 * @packageDocumentation
 */

import type { GitDiffRunner } from "./gitDiff.js";

/** Category of an audit check. */
export type CheckCategory =
  | "architecture"
  | "cli"
  | "design"
  | "docs"
  | "github"
  | "hygiene"
  | "package"
  | "ratchet"
  | "reproducibility"
  | "security"
  | "verification"
  | "workflows"
  | "purity"
  | "types"
  | "resilience"
  | "testing"
  | "supply-chain";

/** Outcome status of an individual audit check. */
export type CheckStatus = "pass" | "fail" | "warn" | "skip";

/** Severity of a failing or warning check. */
export type CheckSeverity = "error" | "warn" | "info";

/** Result of a single audit rule. */
export interface CheckResult {
  readonly id: string;
  readonly category: CheckCategory;
  readonly status: CheckStatus;
  readonly severity: CheckSeverity;
  readonly message: string;
  readonly path?: string;
  readonly remediation?: string;
}

/** Warning and failure thresholds for a numeric metric. */
export interface ThresholdPair {
  readonly warn: number;
  readonly fail: number;
}

/** Configurable thresholds for architecture, complexity, and coverage checks. */
export interface ArchitectureThresholds {
  readonly fileLoc: ThresholdPair;
  readonly functionLoc: ThresholdPair;
  readonly params: ThresholdPair;
  readonly nestingDepth: ThresholdPair;
  readonly cyclomatic: ThresholdPair;
  readonly cognitive: ThresholdPair;
  readonly fanOut: ThresholdPair;
  readonly perFileCoverage: ThresholdPair;
}

/** Configurable thresholds for Ousterhout deep-module and anti-slop design checks. */
export interface DesignConfig {
  readonly minMicroFileLoc: number;
  readonly maxMicroFiles: ThresholdPair;
  readonly shallowExportRatio: number;
  readonly maxShallowModules: ThresholdPair;
  readonly maxPassthroughWrappers: ThresholdPair;
  readonly minModulesForArchitectureDoc: number;
}

/** Configurable policy for zero-LLM security, prompt-injection, and sabotage checks. */
export interface SecurityConfig {
  readonly allowChildProcess: boolean | readonly string[];
  readonly ignorePaths: readonly string[];
  readonly ignorePromptInjectionPaths: readonly string[];
  readonly maxEntropyBlobChars: number;
  readonly promptInjectionThreshold: number;
}

/** Partial override shape accepted in sovereign-standard.json. */
export interface StandardConfig {
  readonly thresholds?: Partial<ArchitectureThresholds>;
  readonly design?: Partial<DesignConfig>;
  readonly security?: Partial<SecurityConfig>;
}

/** Measured structural and complexity metrics for a single function. */
export interface FunctionMetric {
  readonly file: string;
  readonly name: string;
  readonly line: number;
  readonly endLine: number;
  readonly loc: number;
  readonly params: number;
  readonly maxNesting: number;
  readonly cyclomatic: number;
  readonly cognitive: number;
}

/** Measured structural metrics for a single source file. */
export interface FileMetricSummary {
  readonly file: string;
  readonly codeLines: number;
  readonly fanOut: number;
  readonly fileCognitive: number;
  readonly functions: readonly FunctionMetric[];
  readonly swallowedCatchLines: readonly number[];
  readonly explicitAnyLines: readonly number[];
  readonly processExitLines: readonly number[];
}

/** Aggregate architecture and complexity summary across src/. */
export interface ArchitectureSummary {
  readonly filesAnalyzed: number;
  readonly functionsAnalyzed: number;
  readonly maxFileLoc: number;
  readonly maxFunctionLoc: number;
  readonly maxParams: number;
  readonly maxNestingDepth: number;
  readonly maxCyclomatic: number;
  readonly maxCognitive: number;
  readonly maxFileCognitive: number;
  readonly totalCognitive: number;
  readonly maxFanOut: number;
  readonly circularImports: readonly (readonly string[])[];
  readonly swallowedCatches: number;
  readonly explicitAny: number;
  readonly minFileCoveragePct: number | null;
  readonly hotspots: readonly FunctionMetric[];
  readonly fileHotspots: readonly {
    readonly file: string;
    readonly codeLines: number;
    readonly fileCognitive: number;
    readonly maxFnCognitive: number;
    readonly fanOut: number;
  }[];
}

/** Category of a deterministic security finding. */
export type SecurityFindingCategory = "invisible-unicode" | "prompt-injection" | "sabotage";

/** Single deterministic security finding from text or repository scanning. */
export interface SecurityFinding {
  readonly category: SecurityFindingCategory;
  readonly ruleId: string;
  readonly severity: "error" | "warn";
  readonly line: number;
  readonly offset: number;
  readonly signal: string;
  readonly excerpt: string;
  readonly file?: string;
  readonly score?: number;
}

/** Options for scanning untrusted text (PDFs, spreadsheets, docs, comments) before LLM ingestion. */
export interface ScanUntrustedTextOptions {
  readonly promptInjectionThreshold?: number;
  readonly scanPromptInjection?: boolean;
  readonly scanInvisibleUnicode?: boolean;
}

/** Structured result returned by scanUntrustedText. */
export interface UntrustedTextScanResult {
  readonly safe: boolean;
  readonly findings: readonly SecurityFinding[];
  readonly sanitizedText: string;
  readonly invisibleCharsRemoved: number;
  readonly injectionScore: number;
}

/** Options for scanning a repository with scanRepoSecurity. */
export interface SecurityScanOptions {
  readonly maxFileBytes?: number;
  readonly config?: Partial<SecurityConfig>;
}

/** Structured result returned by scanRepoSecurity. */
export interface RepoSecurityScanResult {
  readonly safe: boolean;
  readonly filesScanned: number;
  readonly filesCandidate: number;
  readonly skippedIgnored: number;
  readonly unreadableFiles: readonly string[];
  readonly truncatedFiles: readonly string[];
  readonly invisibleUnicodeFindings: readonly SecurityFinding[];
  readonly promptInjectionFindings: readonly SecurityFinding[];
  readonly sabotageFindings: readonly SecurityFinding[];
}

/** Per-stage file accounting (candidates vs checked vs unreadable/truncated). */
export interface StageScanAccounting {
  readonly candidates: number;
  readonly checked: number;
  readonly unreadable: readonly string[];
  readonly truncated: readonly string[];
}

/** File accounting from the composed sovereign-repo-guardrails secret scan. */
export interface GuardrailsSecretsAccounting {
  readonly total: number;
  readonly checked: number;
  readonly skipped: number;
  readonly skippedByReason: Readonly<Record<string, number>>;
}

/** Authoritative file-count reconciliation and scan-completeness accounting. */
export interface ScanAccounting {
  readonly authority: "git" | "filesystem";
  readonly authoritativeTotal: number;
  readonly walkedFiles: number;
  readonly missingFromWalk: readonly string[];
  readonly walkTruncated: boolean;
  readonly skippedDepth: number;
  readonly skippedSymlinks: number;
  readonly unreadableDirs: readonly string[];
  readonly gitError?: string;
  readonly architecture: StageScanAccounting;
  readonly security: StageScanAccounting & { readonly skippedIgnored: number };
  readonly guardrailsSecrets?: GuardrailsSecretsAccounting;
  readonly complete: boolean;
}

/** Command runner signature for authoritative git tracked-file listing. */
export interface GitFilesRunner {
  (rootDir: string): {
    readonly isGitRepo: boolean;
    readonly files: readonly string[];
    readonly error?: string;
  };
}

/** Persisted .sovereign-ratchet.json baseline. */
export interface RatchetBaseline {
  readonly schemaVersion: "1.0.0";
  readonly maxFileLoc: number;
  readonly maxFunctionLoc: number;
  readonly maxParams: number;
  readonly maxNestingDepth: number;
  readonly maxCyclomatic: number;
  readonly maxCognitive: number;
  readonly maxFileCognitive: number;
  readonly circularImports: number;
  readonly swallowedCatches: number;
  readonly explicitAny: number;
  readonly minFileCoveragePct: number | null;
}

/** Single metric comparison against a ratchet baseline. */
export interface RatchetDelta {
  readonly metric: string;
  readonly baseline: number;
  readonly current: number;
  readonly regressed: boolean;
}

/** Ratchet evaluation summary included in audit reports when a baseline exists. */
export interface RatchetEvaluation {
  readonly baselinePath: string;
  readonly passed: boolean;
  readonly deltas: readonly RatchetDelta[];
}

/** Aggregate counts and score for an audit run. */
export interface AuditSummary {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly warnings: number;
  readonly skipped: number;
  readonly score: number;
}

/** Full deterministic audit report returned by auditRepo. */
export interface AuditReport {
  readonly schemaVersion: "1.0.0";
  readonly toolVersion: string;
  readonly targetName: string;
  readonly strict: boolean;
  readonly passed: boolean;
  readonly summary: AuditSummary;
  readonly checks: readonly CheckResult[];
  readonly metrics?: ArchitectureSummary;
  readonly ratchet?: RatchetEvaluation;
  readonly scanAccounting?: ScanAccounting;
  readonly baseRef?: string;
  readonly changedFiles?: readonly string[];
}

/** Command runner signature for optional GitHub metadata queries. */
export interface GhCommandRunner {
  (args: readonly string[]): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }>;
}

/** Options controlling auditRepo behavior. */
export interface AuditOptions {
  readonly strict?: boolean;
  /** Skip network-dependent checks (such as guardrails.npm-audit) for a strictly zero-network local audit. */
  readonly offline?: boolean;
  /** Scope file-level source, architecture, and security checks to files changed in `<baseRef>...HEAD`. */
  readonly baseRef?: string;
  /** Composed sovereign-repo-guardrails checks: disable them, scan staged content, skip network audit, or inject a runner. */
  readonly guardrails?: {
    readonly disabled?: boolean;
    readonly staged?: boolean;
    readonly offline?: boolean;
    readonly auditRunner?: (directory: string, production: boolean) => { readonly stdout: string; readonly error?: string };
  };
  readonly github?: boolean;
  readonly repoSlug?: string;
  readonly maxFileBytes?: number;
  readonly maxScanFiles?: number;
  readonly toolVersion?: string;
  readonly ghRunner?: GhCommandRunner;
  readonly gitFilesRunner?: GitFilesRunner;
  readonly gitDiffRunner?: GitDiffRunner;
  /** Injectable TypeScript module for testing optional peer behavior (pass null to simulate absent peer). */
  readonly tsModule?: unknown;
  readonly thresholds?: Partial<ArchitectureThresholds>;
  readonly design?: Partial<DesignConfig>;
  readonly security?: Partial<SecurityConfig>;
}

/** Single file action taken (or planned) by scaffoldRepo. */
export interface ScaffoldFileAction {
  readonly path: string;
  readonly action: "created" | "overwritten" | "skipped";
  readonly reason?: string;
}

/** Result returned by scaffoldRepo. */
export interface ScaffoldResult {
  readonly dryRun: boolean;
  readonly actions: readonly ScaffoldFileAction[];
}

/** Options controlling scaffoldRepo / init / audit --fix. */
export interface ScaffoldOptions {
  readonly owner?: string;
  readonly name?: string;
  readonly author?: string;
  readonly force?: boolean;
  readonly dryRun?: boolean;
  readonly prGate?: boolean;
}

/** Result of a manual check-update query. */
export interface CheckUpdateResult {
  readonly packageName: string;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly updateAvailable: boolean;
  readonly registryUrl: string;
  readonly error?: string;
}

/** Feedback issue type matching .github/ISSUE_TEMPLATE/*.yml. */
export type FeedbackType = "bug" | "feature";

/** Structured feedback payload after secret/path redaction. */
export interface FeedbackDraft {
  readonly type: FeedbackType;
  readonly template: string;
  readonly title: string;
  readonly url: string;
  readonly redactedCount: number;
}

/** Checklist item in the Sovereign Public-Repo Launch Standard. */
export interface ChecklistItem {
  readonly id: string;
  readonly stage: "engineering" | "security" | "cli" | "release" | "launch";
  readonly title: string;
  readonly requirement: string;
}
