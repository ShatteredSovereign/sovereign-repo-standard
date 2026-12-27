# Sovereign Suite Update Changelog & What's New Standard

This document is the canonical changelog and What's New contract for Sovereign Suite repositories. All helpers are local, deterministic, and zero-phone-home: they never open a network connection, never start a background watcher, and never write inside sensitive vault directories.

## CHANGELOG.md format

Use Keep a Changelog version headers:

```md
## [X.Y.Z] - YYYY-MM-DD
```

Group notes under these sections:

| Section heading | Aggregated group |
| --- | --- |
| `Features` / `Added` / `New Features` | `features` |
| `Bug fixes` / `Fixed` / `Bug Fixes` | `bugFixes` |
| `Tax-law updates` / `Standards` / `Statutory Updates` | `taxLawUpdates` |
| `Changed` / `Breaking` | `changed` |

`## [Unreleased]` is parsed and ignored by version deltas. Tags may include a leading `v`.

A canonical starter file is scaffolded by `sovereign-repo-standard init`. `sovereign-repo-standard` itself ships a valid `CHANGELOG.md` in this format.

## Delta aggregation

```ts
import { computeChangelogDelta, formatChangelogDelta, parseGitHubReleases } from "sovereign-repo-standard";

const fromFile = computeChangelogDelta(changelogMarkdown, "0.1.0", "0.3.2");
const fromGitHub = computeChangelogDelta(githubReleasesJson, "v0.1.0", "v0.3.2");
console.log(formatChangelogDelta(fromFile, { format: "text" }));
```

`computeChangelogDelta(source, fromVersion, toVersion)` accepts either Keep a Changelog markdown or an array of GitHub Release objects (`{ tag_name, body, published_at }`). It aggregates every version **strictly greater than** `fromVersion` and **less than or equal to** `toVersion`, using semver-aware comparison. The result keeps per-version metadata in `releases` and also returns grouped lists: `features`, `bugFixes`, `taxLawUpdates`, and `changed`.

CLI `check-update` and desktop apps can therefore compute the same delta from a local `CHANGELOG.md` or from GitHub Releases JSON that the caller already fetched. The library never fetches those releases itself.

Malformed, empty, or truncated input returns an empty delta and never throws.

## Formatter

`formatChangelogDelta(delta, { format: "text" | "markdown" | "json" })` produces a concise `What's New (vX.Y.Z -> vA.B.C)` report grouped by Features, Bug fixes, Tax-law updates / Standards, and Changed.

Manual `sovereign-repo-standard check-update` reads the local package `CHANGELOG.md` (or injected GitHub Releases JSON) and prints that report. It makes no network calls. The explicit `update` command is the npm upgrade path.

## First-launch What's New state

Desktop and CLI modules can show a dismissible What's New report once after an update, then reopen full notes later:

```ts
import {
  markVersionSeen,
  readLastSeenVersion,
  shouldShowWhatsNew,
} from "sovereign-repo-standard";

if (shouldShowWhatsNew(statePath, currentVersion)) {
  // render formatChangelogDelta(...)
  markVersionSeen(statePath, currentVersion);
}
```

- `readLastSeenVersion(statePath)` returns the last dismissed version, or `null` when the file is missing or malformed.
- `shouldShowWhatsNew(statePath, currentVersion)` is true on first launch and after an upgrade.
- `markVersionSeen(statePath, version)` (also exported as `dismissWhatsNew`) writes `{ "lastSeenVersion": "X.Y.Z", "dismissedVersion": "X.Y.Z" }` atomically.

The state file is local only. Paths whose segments include `vault`, `vaults`, `.vault`, `sovereign-vault`, `.sovereign-vault`, `.sovereign/vault`, `.env`, or other secret/sensitive names are refused. Symlink targets are refused with `lstatSync`. Override the CLI default with `SOVEREIGN_WHATS_NEW_STATE`.

`sovereign-repo-standard whats-new` shows unseen notes for the running version until `whats-new --dismiss`. `whats-new --all` reprints the full local changelog. `whats-new --peek` shows notes without dismissing them.

## Zero-phone-home rules

- Parsing, aggregation, formatting, and What's New state use local files only.
- `check-update` is offline and user-initiated. Changelog notes come from local `CHANGELOG.md` or caller-supplied GitHub Releases JSON.
- `update` queries npm only because the user ran it.
- No startup hook, install hook, or background job reads or writes What's New state.
