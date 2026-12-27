# Contributing

## Setup

```sh
npm ci
npm run verify
npm run smoke
```

`verify` runs TypeScript strict typechecking, ESLint (zero warnings), Vitest with coverage thresholds, and the production build.

## Module Layout

| File | Responsibility |
| --- | --- |
| `src/index.ts` | Public library entry point. |
| `src/types.ts` | Public TypeScript contracts. |
| `src/fsSafe.ts` | Symlink-safe path containment, bounded file reads, cycle-safe directory walks. |
| `src/checks/docs.ts` | README, LICENSE, SECURITY, CONTRIBUTING, CHANGELOG, and issue template checks. |
| `src/checks/packageJson.ts` | `package.json` metadata, exports, allowlist, engines, scripts, and postinstall checks. |
| `src/checks/workflows.ts` | CI matrix, OIDC Trusted Publishing, permissions, pinned actions, `npm ci`, and secret literal checks. |
| `src/checks/cliAndRepro.ts` | CLI UX capabilities, tests/benchmark reproducibility, and repo hygiene checks. |
| `src/checks/github.ts` | Optional online `--github` rulesets & security check via `gh api`. |
| `src/audit.ts` | Deterministic audit orchestrator and scoring. |
| `src/scaffold.ts` | Safe repository scaffolding for `init` and `audit --fix`. |
| `src/format.ts` | Deterministic text, JSON, and Markdown formatters. |
| `src/crossHints.ts` | Neutral stderr diagnostic cross-hints on real mismatch error paths only. |
| `src/feedback.ts` | Secret/path redaction and pre-filled GitHub issue URL builder. |
| `src/checkUpdate.ts` | Manual-only npm registry lookup used by the explicit `update` command. |
| `src/checkUpdateNotes.ts` | Offline `check-update` CLI that prints the local changelog delta. |
| `src/changelogParse.ts`, `src/changelogDelta.ts`, `src/changelogFormat.ts` | Keep a Changelog parser, multi-version delta aggregator, and What's New formatter. |
| `src/whatsNewState.ts` | Local first-launch What's New state helper (no network; symlink, vault, and secret paths refused). |
| `src/safeLocalPath.ts` | Fail-closed path guard for changelog and What's New files. |
| `src/cliFlags.ts` | Fail-closed CLI flag allowlists; unknown flags exit `2`. |
| `src/sourceRoots.ts` | POSIX source-root normalization and production-file selection. |
| `src/tsErrorRatchet.ts` | Aggregate and optional per-file TypeScript error ratchet. |
| `src/cli.ts`, `src/bin.ts` | Argument parsing, command dispatch, and executable entry point. |

## Standards

- Deep, cohesive modules with strict TypeScript (no `any`, explicit return types, `import type`).
- Zero runtime dependencies.
- Unit, integration, stress, and red-team tests for every feature and security boundary.
