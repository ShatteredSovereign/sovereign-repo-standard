/**
 * Multi-version changelog delta aggregator for local CHANGELOG.md text and
 * GitHub Release arrays. Fail-safe: invalid input yields an empty delta.
 *
 * @packageDocumentation
 */

import { compareSemver } from "./checkUpdate.js";
import {
  normalizeVersion,
  parseChangelogMarkdown,
  parseGitHubReleases,
} from "./changelogParse.js";
import type { ChangelogRelease } from "./changelogParse.js";

/** Aggregated notes between two versions, plus per-release metadata. */
export interface ChangelogDelta {
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly releases: readonly ChangelogRelease[];
  readonly features: readonly string[];
  readonly bugFixes: readonly string[];
  readonly taxLawUpdates: readonly string[];
  readonly changed: readonly string[];
}

/**
 * Aggregate every release strictly greater than `fromVersion` and less than or
 * equal to `toVersion`. `source` may be Keep a Changelog markdown or a GitHub
 * Release array. Never throws.
 */
export function computeChangelogDelta(
  source: unknown,
  fromVersion: unknown,
  toVersion: unknown,
): ChangelogDelta {
  const from = typeof fromVersion === "string" ? fromVersion : "";
  const to = typeof toVersion === "string" ? toVersion : "";
  const fromNorm = normalizeVersion(from);
  const toNorm = normalizeVersion(to);
  if (fromNorm === null || toNorm === null) return emptyDelta(from, to);
  const selected = selectDeltaReleases(loadReleases(source), fromNorm, toNorm);
  return buildDelta(from, to, selected);
}

/**
 * Compute the offline update delta from `currentVersion` to `targetVersion`.
 * When `targetVersion` is omitted, the newest numbered changelog version is used.
 * Never throws and never performs network I/O.
 */
export function checkUpdateFromChangelog(
  source: unknown,
  currentVersion: unknown,
  targetVersion?: unknown,
): ChangelogDelta {
  const current = typeof currentVersion === "string" ? currentVersion : "";
  const target =
    typeof targetVersion === "string" && targetVersion.trim() !== ""
      ? targetVersion
      : (latestChangelogVersion(source) ?? current);
  return computeChangelogDelta(source, current, target);
}

/** Newest numbered version in a changelog source, or `null` when none exist. */
export function latestChangelogVersion(source: unknown): string | null {
  const versions = loadReleases(source)
    .map((release) => normalizeVersion(release.version))
    .filter((version): version is string => version !== null);
  if (versions.length === 0) return null;
  return versions.reduce((best, version) => (compareSemver(version, best) > 0 ? version : best));
}

/** Return true when a delta contains at least one grouped note. */
export function changelogDeltaHasNotes(delta: ChangelogDelta): boolean {
  return (
    delta.features.length + delta.bugFixes.length + delta.taxLawUpdates.length + delta.changed.length > 0
  );
}

function loadReleases(source: unknown): ChangelogRelease[] {
  if (typeof source === "string") return parseChangelogMarkdown(source);
  if (Array.isArray(source)) return parseGitHubReleases(source);
  return [];
}

function selectDeltaReleases(
  releases: readonly ChangelogRelease[],
  fromNorm: string,
  toNorm: string,
): ChangelogRelease[] {
  const selected = releases.filter((release) => isReleaseInDelta(release, fromNorm, toNorm));
  selected.sort((a, b) => compareSemver(b.version, a.version));
  return selected;
}

function isReleaseInDelta(release: ChangelogRelease, fromNorm: string, toNorm: string): boolean {
  if (release.version === "unreleased") return false;
  const version = normalizeVersion(release.version);
  if (version === null) return false;
  return compareSemver(version, fromNorm) > 0 && compareSemver(version, toNorm) <= 0;
}

function buildDelta(from: string, to: string, releases: readonly ChangelogRelease[]): ChangelogDelta {
  return {
    fromVersion: from,
    toVersion: to,
    releases,
    features: flattenGroup(releases, "features"),
    bugFixes: flattenGroup(releases, "bugFixes"),
    taxLawUpdates: flattenGroup(releases, "taxLawUpdates"),
    changed: flattenGroup(releases, "changed"),
  };
}

function flattenGroup(
  releases: readonly ChangelogRelease[],
  group: "features" | "bugFixes" | "taxLawUpdates" | "changed",
): string[] {
  const items: string[] = [];
  for (const release of releases) items.push(...release[group]);
  return items;
}

function emptyDelta(fromVersion: string, toVersion: string): ChangelogDelta {
  return {
    fromVersion,
    toVersion,
    releases: [],
    features: [],
    bugFixes: [],
    taxLawUpdates: [],
    changed: [],
  };
}
