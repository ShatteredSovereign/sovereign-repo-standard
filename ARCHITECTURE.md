# Architecture

`sovereign-repo-standard` is a TypeScript ESM CLI and library that enforces deterministic repository quality, Ousterhout deep-module design, and zero-LLM security gates.

## Module Boundaries

- **`src/analyzer/`** — Pure, side-effect-free static analysis engines over text and tokens:
  - `tokenizer.ts`: Single-pass O(n) TypeScript/JavaScript lexer (ReDoS-free).
  - `bodyComplexity.ts` & `tsMetrics.ts`: Cyclomatic/cognitive complexity, nesting depth, LOC, and parameter extraction.
  - `importGraph.ts`: Relative import resolution, fan-out coupling, and Tarjan-style cycle detection.
  - `hygieneScan.ts`: Swallowed catch blocks, explicit `any`, and `process.exit()` detection.
  - `designScan.ts`: Ousterhout shallow-module, pass-through wrapper, micro-file sprawl, and public-API leakage detection.
  - `promptInjection.ts` & `securityScan.ts`: Zero-LLM invisible Unicode / Trojan Source detector, homoglyph/leetspeak normalizer, multi-signal prompt-injection scanner with character 3-gram cluster scoring, and source/test sabotage scanner. Also exported as `scanUntrustedText()` for direct reuse in LLM harnesses.
- **`src/checks/`** — Deterministic check suites that map analyzer outputs and bounded repo reads into `CheckResult` records (`docs`, `packageJson`, `workflows`, `cliAndRepro`, `architecture`, `design`, `hygiene`, `security`, `verification`, and optional online `github`).
- **`src/checks/guardrails.ts`** — Composition adapter over the public API of the first-party `sovereign-repo-guardrails` package (`scanSecrets`, `findDeadExports`, `auditDependencies`, `readBaseline`/`measureProject`/`compareToBaseline`). It maps guardrails results to `CheckResult` records and holds no rule logic of its own.
- **`src/audit.ts`** — Top-level orchestrator that loads `sovereign-standard.json`, runs all check suites, evaluates `.sovereign-ratchet.json`, and produces a deterministic `AuditReport`.
- **`src/config.ts` & `src/fsSafe.ts`** — Safe configuration loading and symlink-contained, byte-bounded repository file traversal.
- **`src/ratchet.ts`, `src/tsErrorScan.ts`, `src/tsErrorRatchet.ts`, `src/scaffold.ts`, `src/prGate.ts`, `src/format.ts`** — Baseline ratchet engine, TypeScript error measurement, optional per-file TS error ratchet, repo scaffolding, fork-safe PR gate workflow generation, and text/JSON/Markdown formatters.
- **`src/sourceRoots.ts`, `src/scanScope.ts`, `src/checks/configuredInputs.ts`** — POSIX root normalization, explicit multi-root / extension-root resolution, and fail-closed coverage errors for missing or empty configured inputs.
- **`src/changelogParse.ts`, `src/changelogDelta.ts`, `src/changelogFormat.ts`, `src/changelogLoad.ts`** — Keep a Changelog / GitHub Release parsing, multi-version delta aggregation, What's New formatting, and local CHANGELOG.md reads. Zero network calls.
- **`src/whatsNewState.ts`, `src/whatsNewCli.ts`, `src/safeLocalPath.ts`** — Local first-launch What's New state (symlink, vault, and secret paths refused) and the dismissible `whats-new` CLI command.
- **`src/checkUpdateNotes.ts`, `src/cliFlags.ts`** — Offline `check-update` changelog delta and fail-closed CLI flag allowlists.
- **`src/cli.ts`, `src/cliIo.ts`, `src/cliDispatch.ts`, `src/cliCoreCommands.ts`, `src/cliCommands.ts`, `src/bin.ts`** — CLI parsing, shared I/O, command dispatch, and process exit handling.

## Layer Rules

1. `src/analyzer/` never imports from `src/checks/`, `src/cli.ts`, or `src/bin.ts`.
2. Library code never calls `process.exit()` — only `src/bin.ts` translates exit codes.
3. No circular imports anywhere in `src/`.
4. `src/index.ts` re-exports an explicit, typed public contract with zero wildcard re-exports.
5. External process execution (`node:child_process`) is isolated strictly to optional `--github` checks in `src/checks/github.ts` and explicitly allowlisted in `sovereign-standard.json`.
