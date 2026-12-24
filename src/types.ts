/**
 * Public type contracts for sovereign-repo-standard.
 *
 * @packageDocumentation
 */

/** Category of an audit check. */
export type CheckCategory =
  | "docs"
  | "package"
  | "workflows"
  | "cli"
  | "reproducibility"
  | "github";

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
