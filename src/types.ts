/**
 * Public type contracts for sovereign-repo-standard.
 *
 * @packageDocumentation
 */

/** Category of an audit check. */
export type CheckCategory =
  | "architecture"
  | "cli"
  | "docs"
  | "github"
  | "hygiene"
  | "package"
  | "ratchet"
  | "reproducibility"
  | "verification"
  | "workflows";

/** Outcome status of an individual audit check. */
export type CheckStatus = "pass" | "fail" | "warn" | "skip";

/** Severity of a failing or warning check. */
export type CheckSeverity = "error" | "warn" | "info";

/** Result of a single audit rule. */
export interface CheckResult {
  /** Stable kebab-case rule identifier (e.g. "docs.security-md"). */
  readonly id: string;
  /** Logical check group. */
  readonly category: CheckCategory;
  /** Pass, fail, warn, or skip. */
  readonly status: CheckStatus;
  /** Severity level when not passing. */
  readonly severity: CheckSeverity;
  /** Short human-readable summary of what was found. */
  readonly message: string;
  /** Repo-relative path inspected, if applicable. */
  readonly path?: string;
  /** Actionable guidance to resolve a failure or warning. */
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

/** Partial override shape accepted in sovereign-standard.json. */
export interface StandardConfig {
  readonly thresholds?: Partial<ArchitectureThresholds>;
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
  /** Top functions ordered by cognitive then cyclomatic complexity. */
  readonly hotspots: readonly FunctionMetric[];
  /** Per-file aggregate metrics ordered by fileCognitive descending. */
  readonly fileHotspots: readonly {
    readonly file: string;
    readonly codeLines: number;
    readonly fileCognitive: number;
    readonly maxFnCognitive: number;
    readonly fanOut: number;
  }[];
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
  /** Percentage of non-skipped checks that passed (0-100). */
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
}

/** Command runner signature for optional GitHub metadata queries. */
export interface GhCommandRunner {
  (args: readonly string[]): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }>;
}

/** Options controlling auditRepo behavior. */
export interface AuditOptions {
  /** Treat warnings as failures. Defaults to false. */
  readonly strict?: boolean;
  /** Run optional online GitHub ruleset/security checks via gh CLI. Defaults to false. */
  readonly github?: boolean;
  /** Override owner/repo slug for GitHub checks (otherwise parsed from package.json repository). */
  readonly repoSlug?: string;
  /** Maximum bytes read per inspected file. Defaults to 1 MiB. */
  readonly maxFileBytes?: number;
  /** Maximum files scanned when traversing directories. Defaults to 2000. */
  readonly maxScanFiles?: number;
  /** Tool version string stamped into reports. */
  readonly toolVersion?: string;
  /** Injectable gh runner for testing without network access. */
  readonly ghRunner?: GhCommandRunner;
  /** Optional inline threshold overrides (merged over defaults and sovereign-standard.json). */
  readonly thresholds?: Partial<ArchitectureThresholds>;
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
  /** GitHub owner or organization name (e.g. "ShatteredSovereign"). */
  readonly owner?: string;
  /** Repository/package name override. */
  readonly name?: string;
  /** Copyright holder for LICENSE. Defaults to owner or "Infinite Systems LLC". */
  readonly author?: string;
  /** Overwrite existing files. Defaults to false. */
  readonly force?: boolean;
  /** Plan actions without writing to disk. Defaults to false. */
  readonly dryRun?: boolean;
  /** Include the fork-safe .github/workflows/pr-gate.yml workflow. Defaults to false. */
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
