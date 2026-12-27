/**
 * Generic Public-Repo Engineering & Launch Checklist encoded by sovereign-repo-standard.
 *
 * @packageDocumentation
 */

import type { ChecklistItem } from "./types.js";

/** Ordered public-repo engineering and release checklist. */
export const PUBLIC_REPO_CHECKLIST: readonly ChecklistItem[] = [
  {
    id: "docs-complete",
    stage: "engineering",
    title: "Required repository documentation",
    requirement:
      "Include README.md (install, usage, explicit limits), LICENSE, SECURITY.md (private vulnerability reporting), CONTRIBUTING.md, CHANGELOG.md (Keep a Changelog version headers), and structured .github/ISSUE_TEMPLATE forms.",
  },
  {
    id: "package-hygiene",
    stage: "engineering",
    title: "package.json hygiene",
    requirement:
      "Declare engines.node, explicit files allowlist, exports map, repository metadata, deterministic verify scripts, and zero preinstall/install/postinstall banners.",
  },
  {
    id: "deep-modules-and-tests",
    stage: "engineering",
    title: "Deep modules, stress tests, and red-team tests",
    requirement:
      "Verify unit, integration, stress (high volume/large inputs), and red-team (traversal, symlink, ReDoS, evasion) suites with strict TypeScript and zero-warning lint.",
  },
  {
    id: "ci-matrix-and-oidc",
    stage: "security",
    title: "Cross-platform CI and OIDC Trusted Publishing",
    requirement:
      "Run CI across Ubuntu, macOS, and Windows with explicit least-privilege permissions, pinned Actions, deterministic npm ci, and OIDC id-token: write in release.yml (no static NPM_TOKEN).",
  },
  {
    id: "github-rulesets",
    stage: "security",
    title: "Repository rulesets and security gates",
    requirement:
      "Enable Secret Scanning, Push Protection, Private Vulnerability Reporting, PR-only main branch protection with linear history, and immutable v* release tags.",
  },
  {
    id: "cli-ux-and-silence",
    stage: "cli",
    title: "Clean CLI UX, manual check-update, and redacted feedback",
    requirement:
      "Provide deterministic --json output, manual-only check-update, redacted feedback command synced to issue templates, Star/Feedback links only in interactive --help/feedback (zero CI/pipe/JSON noise), and neutral stderr cross-hints only on real mismatch error paths. Optional, recommended for CLIs: zero-telemetry update UX with an offline build-age hint on interactive stderr and an explicit opt-in 'update' command with --apply and --dry-run that never modifies project-local installs. When checking for updates, print the local CHANGELOG.md What's New delta from an offline, user-initiated check-update.",
  },
  {
    id: "reproducible-benchmark",
    stage: "release",
    title: "Reproducible benchmark / stress report",
    requirement:
      "Ship a single-command reproducible benchmark/stress script (scripts/benchmark.mjs) and commit its measured output to docs/.",
  },
  {
    id: "smoke-and-logged-out-verify",
    stage: "launch",
    title: "End-to-end smoke test and logged-out verification",
    requirement:
      "Pack and smoke-test the built artifact in a clean environment, then verify public links, README rendering, and registry metadata as a logged-out visitor.",
  },
  {
    id: "design.deep-modules",
    stage: "engineering",
    title: "Ousterhout deep modules & ARCHITECTURE.md",
    requirement: "Avoid shallow wrappers, micro-file sprawl, wildcard index re-exports, and document module boundaries in ARCHITECTURE.md.",
  },
  {
    id: "security.zero-llm-gate",
    stage: "security",
    title: "Invisible Unicode, prompt-injection & sabotage gate",
    requirement: "Block Trojan Source bidi overrides, Unicode tag-block stealth payloads, AI-reviewer hijack directives, .skip tests, and obfuscated blobs in CI.",
  },
];
