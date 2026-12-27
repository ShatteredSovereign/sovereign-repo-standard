/**
 * CLI, scaffold, update, feedback, and checklist public types.
 *
 * @packageDocumentation
 */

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
