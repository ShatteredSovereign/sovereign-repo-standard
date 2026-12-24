/**
 * Pure secret/path redaction and pre-filled GitHub issue URL builder for the
 * built-in feedback command. Zero network calls.
 *
 * Field IDs are kept in sync with .github/ISSUE_TEMPLATE/bug_report.yml and
 * .github/ISSUE_TEMPLATE/feature_request.yml (verified by automated tests).
 *
 * @packageDocumentation
 */

import * as os from "node:os";
import type { FeedbackDraft, FeedbackType } from "./types.js";

/** Repository URL used for Star and Feedback links. */
export const REPO_URL = "https://github.com/ShatteredSovereign/sovereign-repo-standard";

/** Issue form filenames in .github/ISSUE_TEMPLATE/. */
export const ISSUE_TEMPLATES: Record<FeedbackType, string> = {
  bug: "bug_report.yml",
  feature: "feature_request.yml",
};

const SECRET_PATTERNS: readonly { readonly regex: RegExp; readonly replacement: string }[] = [
  { regex: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, replacement: "[REDACTED_GH_TOKEN]" },
  { regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: "[REDACTED_GH_PAT]" },
  { regex: /\bnpm_[A-Za-z0-9]{20,}\b/g, replacement: "[REDACTED_NPM_TOKEN]" },
  { regex: /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, replacement: "[REDACTED_API_KEY]" },
  { regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED_API_KEY]" },
  { regex: /\bAKIA[0-9A-Z]{16}\b/g, replacement: "[REDACTED_AWS_KEY]" },
  { regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, replacement: "Bearer [REDACTED_TOKEN]" },
  { regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: "[REDACTED_EMAIL]" },
];

/** Result of redacting sensitive tokens and local paths from text. */
export interface RedactionResult {
  readonly text: string;
  readonly count: number;
}

/**
 * Strip local home directory paths and common secret/token formats from text.
 */
export function redactText(input: string, homeDir: string = os.homedir()): RedactionResult {
  let out = input;
  let count = 0;

  if (homeDir && homeDir.length > 1) {
    const escaped = homeDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const homeRegex = new RegExp(escaped, "g");
    out = out.replace(homeRegex, () => {
      count += 1;
      return "~";
    });
  }

  // Also strip generic Unix/Windows home path prefixes for portability.
  out = out.replace(/(?:\/Users\/|\/home\/|C:\\Users\\)[^\s/\\"']+/g, () => {
    count += 1;
    return "~";
  });

  for (const { regex, replacement } of SECRET_PATTERNS) {
    out = out.replace(regex, () => {
      count += 1;
      return replacement;
    });
  }

  return { text: out, count };
}

/** Input fields for building a pre-filled feedback issue URL. */
export interface FeedbackInput {
  readonly type: FeedbackType;
  readonly title: string;
  readonly summary: string;
  readonly expected?: string;
  readonly reproduce?: string;
  readonly logs?: string;
  readonly version: string;
  readonly nodeVersion?: string;
  readonly platform?: string;
  readonly homeDir?: string;
}

/**
 * Build a redacted, pre-filled GitHub issue URL matching .github/ISSUE_TEMPLATE/*.yml.
 */
export function buildFeedbackDraft(input: FeedbackInput): FeedbackDraft {
  const home = input.homeDir ?? os.homedir();
  const template = ISSUE_TEMPLATES[input.type];
  let redactedCount = 0;

  const clean = (val: string): string => {
    const res = redactText(val, home);
    redactedCount += res.count;
    return res.text;
  };

  const title = clean(input.title.trim() || (input.type === "bug" ? "Bug report" : "Feature request"));
  const params = new URLSearchParams();
  params.set("template", template);
  params.set("title", title);

  if (input.type === "bug") {
    params.set("what-happened", clean(input.summary));
    if (input.expected) params.set("expected", clean(input.expected));
    if (input.reproduce) params.set("reproduce", clean(input.reproduce));
    params.set("version", clean(input.version));
    params.set("node", clean(input.nodeVersion ?? process.version));
    params.set("os", clean(input.platform ?? `${process.platform} ${os.release()}`));
    if (input.logs) params.set("logs", clean(input.logs));
  } else {
    params.set("problem", clean(input.summary));
    if (input.expected) params.set("proposal", clean(input.expected));
    params.set("version", clean(input.version));
  }

  const url = `${REPO_URL}/issues/new?${params.toString()}`;
  return { type: input.type, template, title, url, redactedCount };
}
