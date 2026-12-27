/**
 * Keep a Changelog parser for Sovereign Suite release notes.
 * Fail-safe: malformed or empty input yields an empty list and never throws.
 *
 * @packageDocumentation
 */

/** Grouped changelog buckets used by the What's New aggregator. */
export type ChangelogGroup = "features" | "bugFixes" | "taxLawUpdates" | "changed";

/** One parsed release, with notes already mapped into the four standard groups. */
export interface ChangelogRelease {
  readonly version: string;
  readonly date: string | null;
  readonly features: readonly string[];
  readonly bugFixes: readonly string[];
  readonly taxLawUpdates: readonly string[];
  readonly changed: readonly string[];
}

/** Minimal GitHub Release object used by CLI and desktop update checks. */
export interface GitHubReleaseLike {
  readonly tag_name: string;
  readonly body: string | null;
  readonly published_at?: string | null;
}

interface MutableRelease {
  version: string;
  date: string | null;
  features: string[];
  bugFixes: string[];
  taxLawUpdates: string[];
  changed: string[];
}

interface ParseState {
  readonly releases: MutableRelease[];
  current: MutableRelease | null;
  group: ChangelogGroup | null;
}

const VERSION_HEADER =
  /^##\s+\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?(?:\s+-\s+(\d{4}-\d{2}-\d{2}))?\s*$/;
const UNRELEASED_HEADER = /^##\s+\[?unreleased\]?\s*$/i;
const SECTION_HEADER = /^###\s+(.+?)\s*$/;
const BULLET = /^\s*[-*+]\s+(.+?)\s*$/;
const SEMVER_CORE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const ISO_DATE_PREFIX = /^(\d{4}-\d{2}-\d{2})/;
const MAX_CHANGELOG_CHARS = 1_048_576;

const SECTION_GROUPS: Readonly<Record<string, ChangelogGroup>> = {
  features: "features",
  added: "features",
  "new features": "features",
  "new feature": "features",
  fixed: "bugFixes",
  "bug fixes": "bugFixes",
  "bug fix": "bugFixes",
  "tax-law updates": "taxLawUpdates",
  "tax law updates": "taxLawUpdates",
  "statutory updates": "taxLawUpdates",
  standards: "taxLawUpdates",
  standard: "taxLawUpdates",
  changed: "changed",
  breaking: "changed",
  "breaking changes": "changed",
  deprecated: "changed",
  removed: "changed",
  security: "changed",
};

/**
 * Normalize a version or tag to `major.minor.patch` with an optional pre-release.
 * Returns `null` when the value is missing or not semver-shaped.
 */
export function normalizeVersion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = SEMVER_CORE.exec(raw.trim());
  return match?.[1] ?? null;
}

/**
 * Parse Keep a Changelog markdown into release records.
 * Unreleased sections are kept with version `unreleased`. Never throws.
 */
export function parseChangelogMarkdown(markdown: unknown): ChangelogRelease[] {
  if (typeof markdown !== "string" || markdown.trim() === "") return [];
  const text = markdown.length > MAX_CHANGELOG_CHARS ? markdown.slice(0, MAX_CHANGELOG_CHARS) : markdown;
  const state: ParseState = { releases: [], current: null, group: null };
  for (const rawLine of text.split(/\r?\n/)) consumeChangelogLine(state, rawLine);
  if (state.current !== null) state.releases.push(state.current);
  return state.releases.map(freezeRelease);
}

/**
 * Parse an array of GitHub Release objects through the same changelog mapper.
 * Invalid entries are skipped. Never throws.
 */
export function parseGitHubReleases(input: unknown): ChangelogRelease[] {
  if (!Array.isArray(input)) return [];
  const out: ChangelogRelease[] = [];
  const seen = new Set<string>();
  for (const item of input) appendGitHubRelease(out, seen, item);
  return out;
}

function consumeChangelogLine(state: ParseState, rawLine: string): void {
  const line = rawLine.replace(/\s+$/, "");
  if (startReleaseIfHeader(state, line)) return;
  if (state.current === null) return;
  if (applySectionHeader(state, line)) return;
  appendBullet(state.current, state.group, line);
}

function startReleaseIfHeader(state: ParseState, line: string): boolean {
  const next = parseVersionHeader(line);
  if (next === null) return false;
  if (state.current !== null) state.releases.push(state.current);
  state.current = next;
  state.group = null;
  return true;
}

function parseVersionHeader(line: string): MutableRelease | null {
  if (UNRELEASED_HEADER.test(line)) return emptyMutable("unreleased", null);
  const match = VERSION_HEADER.exec(line);
  if (match === null || match[1] === undefined) return null;
  return emptyMutable(match[1], match[2] ?? null);
}

function applySectionHeader(state: ParseState, line: string): boolean {
  const match = SECTION_HEADER.exec(line);
  if (match === null || match[1] === undefined) return false;
  state.group = SECTION_GROUPS[normalizeSectionTitle(match[1])] ?? "changed";
  return true;
}

function normalizeSectionTitle(title: string): string {
  return title.trim().toLowerCase().replace(/[:#]+$/g, "").trim();
}

function appendBullet(current: MutableRelease, group: ChangelogGroup | null, line: string): void {
  const match = BULLET.exec(line);
  if (match === null || match[1] === undefined) return;
  const item = match[1].trim();
  if (item === "") return;
  current[group ?? classifyUnsectionedBullet(item)].push(item);
}

function classifyUnsectionedBullet(item: string): ChangelogGroup {
  const lower = item.toLowerCase();
  if (lower.startsWith("added") || lower.startsWith("new ")) return "features";
  if (lower.startsWith("fixed") || lower.startsWith("fix ")) return "bugFixes";
  if (lower.startsWith("tax-law") || lower.startsWith("statutory") || lower.startsWith("standard")) {
    return "taxLawUpdates";
  }
  return "changed";
}

function appendGitHubRelease(out: ChangelogRelease[], seen: Set<string>, item: unknown): void {
  for (const release of releasesFromGitHubItem(item)) {
    if (seen.has(release.version)) continue;
    seen.add(release.version);
    out.push(release);
  }
}

function releasesFromGitHubItem(item: unknown): ChangelogRelease[] {
  const release = readGitHubRelease(item);
  if (release === null) return [];
  const body = typeof release.body === "string" ? release.body : "";
  const parsed = parseChangelogMarkdown(body);
  if (parsed.length > 0) return stampReleaseDates(parsed, release);
  return synthesizeReleaseFromBody(release, body);
}

function readGitHubRelease(item: unknown): GitHubReleaseLike | null {
  const record = asRecord(item);
  if (record === null) return null;
  const tag = stringField(record, "tag_name");
  if (tag === null || tag.trim() === "") return null;
  return buildGitHubRelease(tag, record);
}

function asRecord(item: unknown): Record<string, unknown> | null {
  if (typeof item !== "object" || item === null) return null;
  return item as Record<string, unknown>;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function buildGitHubRelease(tag: string, record: Record<string, unknown>): GitHubReleaseLike {
  const published = stringField(record, "published_at");
  return {
    tag_name: tag,
    body: stringField(record, "body"),
    ...(published !== null ? { published_at: published } : {}),
  };
}

function synthesizeReleaseFromBody(release: GitHubReleaseLike, body: string): ChangelogRelease[] {
  const version = normalizeVersion(release.tag_name);
  if (version === null) return [];
  const date = dateFromPublished(release.published_at) ?? "1970-01-01";
  return parseChangelogMarkdown(`## [${version}] - ${date}\n${body}`);
}

function stampReleaseDates(
  parsed: readonly ChangelogRelease[],
  release: GitHubReleaseLike,
): ChangelogRelease[] {
  const fallback = dateFromPublished(release.published_at);
  return parsed.map((entry) => (entry.date !== null || fallback === null ? entry : { ...entry, date: fallback }));
}

function dateFromPublished(publishedAt: string | null | undefined): string | null {
  if (typeof publishedAt !== "string") return null;
  return ISO_DATE_PREFIX.exec(publishedAt)?.[1] ?? null;
}

function emptyMutable(version: string, date: string | null): MutableRelease {
  return { version, date, features: [], bugFixes: [], taxLawUpdates: [], changed: [] };
}

function freezeRelease(entry: MutableRelease): ChangelogRelease {
  return {
    version: entry.version,
    date: entry.date,
    features: entry.features,
    bugFixes: entry.bugFixes,
    taxLawUpdates: entry.taxLawUpdates,
    changed: entry.changed,
  };
}
