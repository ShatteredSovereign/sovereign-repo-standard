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
  { regex: /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,24}\b/g, replacement: "[REDACTED_EMAIL]" },
];

/**
 * Names whose assigned value is treated as a secret, e.g. `password=...`,
 * `AWS_SECRET_ACCESS_KEY: ...`, `"apiKey": "..."`, `--token ...`.
 */
const SECRET_WORD = "(?<![A-Za-z])(?:api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|passphrase|pwd|credential|private[_-]?key)(?![A-Za-z])";

/** A quoted value, or an unquoted value that runs to the next whitespace. */
const SECRET_VALUE = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s"']+)`;

/** `name=value`, `name: value`, `"name": "value"`. */
const SECRET_ASSIGNMENT = new RegExp(
  `(["']?[A-Za-z0-9_.-]{0,40}${SECRET_WORD}[A-Za-z0-9_.-]{0,40}["']?\\s*[:=]\\s*)${SECRET_VALUE}`,
  "gi",
);

/** Command-line flags such as `--password value` or `--api-key=value`. */
const SECRET_FLAG = new RegExp(`(--?[A-Za-z0-9_-]{0,40}${SECRET_WORD}[A-Za-z0-9_-]{0,40}(?:=|[ \\t]+))${SECRET_VALUE}`, "gi");

/** `scheme://user:password@host` credentials inside URLs. */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]{1,256}):([^\s/@]{1,256})@/gi;

const REDACTED_VALUE = "[REDACTED_SECRET]";

/** Replace the value part of a secret assignment or flag, keeping quotes and any earlier redaction marker. */
function redactAssignedValue(match: string, prefix: string): string {
  const value = match.slice(prefix.length);
  if (value.includes("[REDACTED")) return match;
  const quote = value.startsWith('"') || value.startsWith("'") ? value.charAt(0) : "";
  return `${prefix}${quote}${REDACTED_VALUE}${quote}`;
}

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

  out = out.replace(URL_CREDENTIALS, (_m: string, prefix: string) => {
    count += 1;
    return `${prefix}:${REDACTED_VALUE}@`;
  });

  for (const regex of [SECRET_ASSIGNMENT, SECRET_FLAG]) {
    out = out.replace(regex, (match: string, prefix: string) => {
      const replaced = redactAssignedValue(match, prefix);
      if (replaced !== match) count += 1;
      return replaced;
    });
  }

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
  const counter = { count: 0 };
  const clean = (val: string): string => {
    const res = redactText(val, home);
    counter.count += res.count;
    return res.text;
  };
  const fallback = input.type === "bug" ? "Bug report" : "Feature request";
  const title = clean(input.title.trim() || fallback);
  const params = new URLSearchParams({ template, title });
  populateFeedbackParams(params, input, clean);
  const url = `${REPO_URL}/issues/new?${params.toString()}`;
  return { type: input.type, template, title, url, redactedCount: counter.count };
}

function populateFeedbackParams(
  params: URLSearchParams,
  input: FeedbackInput,
  clean: (val: string) => string,
): void {
  if (input.type === "bug") {
    populateBugParams(params, input, clean);
    return;
  }
  params.set("problem", clean(input.summary));
  if (input.expected) params.set("proposal", clean(input.expected));
  params.set("version", clean(input.version));
}

function populateBugParams(
  params: URLSearchParams,
  input: FeedbackInput,
  clean: (val: string) => string,
): void {
  params.set("what-happened", clean(input.summary));
  if (input.expected) params.set("expected", clean(input.expected));
  if (input.reproduce) params.set("reproduce", clean(input.reproduce));
  params.set("version", clean(input.version));
  params.set("node", clean(input.nodeVersion ?? process.version));
  params.set("os", clean(input.platform ?? `${process.platform} ${os.release()}`));
  if (input.logs) params.set("logs", clean(input.logs));
}
