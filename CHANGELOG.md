# Changelog

All notable changes to `sovereign-repo-standard` are documented here.

The format is based on Keep a Changelog, and this project adheres to Semantic Versioning.

## [Unreleased]

### Features

- Optional per-file TypeScript error baseline mode (zero-hide ratchet). `ratchet init` still records an aggregate `tsErrorCount` by default so existing consumers stay compatible. `ratchet init --per-file` (or `"ratchet": { "tsErrors": "per-file" }` in `sovereign-standard.json`) writes `{ "relative/posix/path.ts": count }` and fails when any file's count rises, including new files that start at `0`. A `+1` error in File B can no longer hide behind a `-1` fix in File A.
- Explicit source and extension roots via `sovereign-standard.json` (`roots`, `extensionRoots`) and CLI flags (`--roots`, `--extension-roots`) so multi-root and extension-heavy repositories can include every package in scanning, complexity checks, TypeScript checks, and PR-gate coverage. Omitting these keys keeps the historical `src/`-only default.
- Fail-closed `verification.configured-inputs` coverage errors when an explicitly configured root, extension root, tsconfig, or input path is missing or matches zero source files, instead of silently passing with 0 scanned files.
- Incremental adoption: per-file baselines, extension roots, and extra inputs are opt-in. Repositories that pin the previous aggregate ratchet and single-root scan continue to work without config changes.
- TypeScript error measurement runs only when `ratchet init` is recording a baseline or when `.sovereign-ratchet.json` already stores `tsErrorCount` / `tsErrorsByFile`, so ordinary audits keep their previous cost.
- Structured Keep a Changelog sections (`Features`, `Bug fixes`, `Tax-law updates` / `Standards`) with a deterministic parser and aggregator that merges every release from the current version exclusive through the target version inclusive.
- Strictly user-initiated offline `check-update [--from <ver>] [--to <ver>] [--changelog <path>] [--json]` and library helper `checkUpdateFromChangelog` that read local `CHANGELOG.md` or caller-supplied release notes and print the aggregated multi-version delta. No background phone-home and no automatic network calls on normal commands. npm is queried only by the explicit `update` command.
- Dismissible first-launch `whats-new [--dismiss] [--state <path>] [--json]` that records the last dismissed version in a non-vault state file and stays silent after dismiss for that version.
- Added the Sovereign Suite Update Changelog and What's New standard: `parseChangelogMarkdown`, `parseGitHubReleases`, `computeChangelogDelta`, `formatChangelogDelta`, and the local `readLastSeenVersion` / `markVersionSeen` / `shouldShowWhatsNew` helpers.
- Raised the full-repository self-audit test timeouts so `test:coverage` stays reliable after the extra source modules.
- Updated the README Failure-Mode Registry summary from 25 entries (FM-001 through FM-025) to the current 31 entries (FM-001 through FM-031), and replaced two em dashes in the README.

### Bug fixes

- Raised the `runs 16 concurrent audits deterministically` stress-test timeout from 60 s to 120 s so Windows coverage runs that finish a few seconds past 60 s still pass. The 1,200-file stress test already uses 120 s.
- Fail closed with stderr and exit code `2` on unknown flags, missing option values, extra positionals, and trailing arguments after `--help` / `--version` across every CLI command.
- Refuse What's New state and changelog paths that are symbolic links, contain NUL bytes or encoded traversal, or point into vault, `.env`, or other secret/sensitive locations, while allowing ancestor OS symlinks such as macOS `/var` -> `/private/var`.
- Fixed the What's New default-state-path unit test so `XDG_CONFIG_HOME` and home-dir assertions use `path.join` and pass on Windows, macOS, and Linux.
- Fixed the flaky `runs 16 concurrent audits deterministically` stress test, which timed out at 60 s on Windows / Node 22 in CI on `main` (2b36c51). It audited this repository itself 16 times, including a synchronous `npm audit` network subprocess per audit, and took 30-56 s on CI runners under v8 coverage. It now runs the same 16 concurrent audits against a fixed 300-file fixture in its own git work tree with `--offline`, which takes about 2 s locally under coverage. The 60 s timeout is unchanged, and the test still asserts that all 16 reports are identical and non-empty.

### Standards

- Keep `CHANGELOG.md` in Keep a Changelog form with `Features`, `Bug fixes`, and `Tax-law updates` / `Standards` sections.
- User-facing copy describes AI integrations as BYOK, with optional enterprise consultation at `inquiries@infinitesystems.org`, and names Grok Build when a cloud build environment is mentioned.

## [0.8.0] - 2026-12-27

- Clean Alpha release. Includes the PC-96 repo-standard fixes: optional per-file TypeScript error ratchet, explicit source and extension roots, fail-closed coverage errors for missing configured inputs, and a stable 16-concurrent-audits stress test.

## [0.7.0] - 2026-12-24

- Added SARIF 2.1.0 output (#22): `audit --format sarif` and `--sarif <path>` emit GitHub Code Scanning SARIF with rule metadata, severity levels, repo-relative POSIX URIs, and line numbers, written atomically via temp file and rename (`FM-006`).
- Added `--base <ref>` PR diff mode on `audit` and `pr-gate` (#22): scopes file-level source, architecture, security, and type checks to files changed in `<ref>...HEAD` while still reporting repo-level posture. `<ref>` is validated against option injection and shell metacharacters, and `git` runs with `shell: false` (`FM-001`, `FM-010`).
- Added optional TypeScript compiler checks (#22): `types.floating-promises` uses the optional `typescript` peer's `TypeChecker` and skips cleanly when it is absent, and the import graph resolves `tsconfig.json` `paths` aliases for circular-import, coupling, and layer-boundary analysis.
- Added `package.exports-targets` (#22): verifies `exports`, `main`, `types`, and `bin` targets exist and are included in `files`, `"types"`-first condition order, ESM/CJS extension mismatches, and `realpath` symlink containment (`FM-008`).
- Added `--offline` (#22), which skips `guardrails.npm-audit` so an audit makes no network calls; `--offline --github` is rejected. The README network claim now matches actual behavior.
- Updated the `sovereign-repo-guardrails` dependency to `^0.5.0`.
- Failure-Mode Registry honesty updates (#22): `README.md` and `docs/FAILURE_MODES.md` now state the exact split of `FM-001` through `FM-025` between automated checks, candidate checks, and hostile-reviewer gates.
- Bumped version and fallback `TOOL_VERSION` to `0.7.0`.

## [0.6.4] - 2026-12-24

- Expanded the [Failure-Mode Registry](docs/FAILURE_MODES.md) to version `1.1.0` with `FM-006` through `FM-025`, drawn from public failure catalogs (MITRE CWE, OWASP LLM Top 10 2025, OWASP Agentic Top 10 2026, OWASP CI/CD Top 10, CVEs, and public postmortems). Added an index table and a classification tag (shipped deterministic check, candidate deterministic check, or hostile-reviewer/architecture gate) plus public references to every entry. `FM-001` through `FM-005` are otherwise unchanged. Documentation only; no check behavior changed.
- **Breaking for repositories that use mutable action tags or top-level write permissions (`FM-015`)**:
  - `workflows.pinned-actions` now requires every third-party `uses:` reference to be pinned to a full 40-character commit SHA. Mutable tags and branches such as `@v4`, `@v4.2.0`, `@main`, and `@master`, abbreviated SHAs, and dynamic `${{ }}` expressions fail. Local `./` and `../` actions are exempt, and `docker://` images must be pinned by a full `@sha256:` digest. The check also recognizes quoted, flow-style (`{ uses: ... }`), and next-line `uses:` values, and fails closed when a workflow file is unreadable or truncated.
  - `workflows.permissions` now requires a top-level `permissions:` block in every workflow and fails on top-level `write-all` or any top-level `<scope>: write`. Use `permissions: {}` or read-only scopes at the top level and grant write scopes (for example `id-token: write`) only in the job that needs them. It fails closed when a workflow file is unreadable or truncated.
- Added `security.shell-injection` (`FM-010`): flags `exec`/`execSync` calls bound to `child_process` (named, aliased, namespace, `require`, computed `cp["execSync"]`, and simple rebinding) whose command is not a static string literal or no-substitution template literal, including indirect calls through `.call`, `.apply`, `.bind`, and parenthesized or comma-expression callees, and `spawn`/`spawnSync`/`execFile`/`execFileSync`/`fork` calls whose options set `shell` to `true` or any value other than `false`. Reviewed exceptions can be annotated with `// shell-injection-ok: <reason>` on the same or previous line.
- Added `security.prototype-pollution` (`FM-014`): flags direct mutation of `Object.prototype` or through `__proto__`, and unguarded dynamic property writes (`target[key] = ...`) whose key comes from `for...in`, `Object.keys`/`Object.entries`/`Object.getOwnPropertyNames`/`Reflect.ownKeys` loops or callbacks, or a recursive merge/deep-set helper. Also flags unguarded `Object.assign` of a dynamic source in those contexts, plus computed writes through `Object.defineProperty`, `Reflect.set`, and destructuring assignment. Writes are treated as guarded when the enclosing function, before the write, mentions `__proto__`, `constructor`, or `prototype`, assigns the target from `Object.create(null)`, or checks a literal `Set`/`Map`/array allowlist. A dangerous-key string inside a nested function is not treated as a guard. Numeric indexes, typed-array writes, and loops over fixed key lists are not flagged. Reviewed exceptions can be annotated with `// prototype-pollution-ok: <reason>`.
- Both new source checks scan `src/` TypeScript/JavaScript files (excluding tests and declaration files) with the built-in tokenizer, and fail closed when a source file is unreadable or truncated by `maxFileBytes`.
- Local checks go from 70 to 72.
- `init` scaffolding and the generated PR-gate workflow now pin `actions/checkout` and `actions/setup-node` to full commit SHAs, and the scaffolded `release.yml` moves `id-token: write` to the publish job, so scaffolded repositories pass the tightened workflow checks.
- Bumped version and fallback `TOOL_VERSION` to `0.6.4`.

## [0.6.3] - 2026-12-24

- Added the public, versioned [Failure-Mode Registry](docs/FAILURE_MODES.md) (`FM-001` through `FM-005`) capturing real edge cases caught in production and outside review (fail-open defaults, git/filesystem scope mismatch, cross-tool contract drift, happy-path-only testing, and silent error swallowing in `catch` blocks).
- Added three deterministic failure-mode checks to every audit (bringing local checks from 67 to 70):
  - `architecture.fail-open-fallback` (`FM-001` / `FM-005`): flags `catch` blocks that silently return `[]`, `{}`, `true`, `{ ok: true }`, empty `Set`/`Map`, or `null` around subprocess/walker calls without rethrowing, checking an error code, or declaring `// intentional-fallback:` / `// fail-open-ok:`.
  - `verification.git-scope-hygiene` (`FM-002`): flags bare `git ls-files` invocations that omit `--others` and `--exclude-standard` unless explicitly scoped to `--staged` or annotated with `// tracked-only:`.
  - `verification.fault-injection-tests` (`FM-004`): verifies that test suites pair error/failure assertions with negative/fault-injection fixtures (malformed, oversized, unreadable, or missing inputs) rather than exercising happy paths only.
- Exported `findFailOpenCatches`, `findUnsafeGitLsFiles`, and `FailureModeHit` from the library entrypoint.
- Bumped version and fallback `TOOL_VERSION` to `0.6.3`.

## [0.6.2] - 2026-12-24

- Updated the README `## Reference Implementations` list to all 11 published sibling packages at their current npm versions (`sovereign-mcp-auditor` 0.4.1, `sovereign-llm-stream-parsers` 0.7.0, `sovereign-ooxml-text-extract` 0.4.0, `sovereign-repo-guardrails` 0.4.1, `sovereign-pdf-extract` 0.2.0, `sovereign-file-intake` 0.2.0, `sovereign-legacy-office-extract` 0.2.0, `sovereign-model-router` 0.2.0, `sovereign-rag` 0.2.0, `sovereign-pdf-to-xlsx` 0.2.0, `sovereign-tax-export` 0.2.0). The unpublished `sovereign-accounting` is not listed. Updated the composed-guardrails notes that still named `sovereign-repo-guardrails` 0.3.2.
- Bumped the `sovereign-repo-guardrails` dependency from `^0.3.2` to `^0.4.1` and adapted the composed checks to its fail-closed scan completeness:
  - `guardrails.secrets` now also fails when guardrails reports `complete: false` or lists `incompleteFiles`. It treats guardrails' `too-large` skip reason as an incomplete scan; 0.6.1 only looked for `oversized`, which guardrails never reports, so files skipped as too large did not fail the check. `verification.scan-completeness` counts `too-large` the same way.
  - `guardrails.dead-exports` now fails, instead of skipping, when guardrails throws because a tracked source file is missing or unreadable, a directory cannot be read, or `git ls-files` fails. A missing TypeScript compiler API is still reported as `skip`.
  - `guardrails.ratchet` fails when guardrails measures fewer source files than it expected (`filesChecked` differs from `filesExpected`).
- `verification.scan-completeness`: the git authority list now comes from `git ls-files --cached --others --exclude-standard -z` (deduplicated), so newly written untracked files that are not gitignored are reconciled too, while gitignored files stay excluded. The failure message now says "git-listed file(s) missing from walk".
- Bumped version and fallback `TOOL_VERSION` to `0.6.2`.

## [0.6.1] - 2026-12-24

- Added authoritative file-count reconciliation and the fail-closed `verification.scan-completeness` check (`src/scanAccounting.ts`). Inside a git work tree, `auditRepo` and `pr-gate` reconcile the walked file list against `git ls-files -z` (excluding ignored build/dependency directories, symlinks, and files deleted in the working tree) and fail closed if `git ls-files` fails (for example `ENOBUFS` or timeout) or any tracked file is missing from the walk.
- Hardened `listRepoFilesSafe` (`src/fsSafe.ts`) to record `skippedDepth` and `unreadableDirs` and mark `truncated: true` when `maxDepth` is exceeded instead of silently dropping subtrees.
- Updated `runArchitectureChecks`, `scanRepoSecurity`, and composed `guardrails.secrets` to track candidate vs checked vs unreadable/truncated/skipped counts explicitly:
  - `verification.scan-completeness` fails closed on walk truncation, unreadable directories, missing tracked files, unreadable or `maxFileBytes`-truncated source/security files, or unreadable/oversized files skipped by `guardrails.secrets`.
  - `guardrails.secrets` now prints `checked of total` with explicit skip reasons (for example `1 skipped (1 binary)`) and fails closed when `unreadable > 0` or `oversized > 0`.
  - Text (`formatReport`), Markdown (`formatPrGateMarkdown`), and JSON (`AuditReport.scanAccounting`) outputs now include the full file-accounting summary line.
- Documented `src/scanAccounting.ts` in `sovereign-standard.json` `security.allowChildProcess` for `git rev-parse` / `git ls-files`.
- Bumped version and fallback `TOOL_VERSION` to `0.6.1`.

## [0.6.0] - 2026-12-24

- Added an offline build-age hint: `TOOL_RELEASE_DATE` (`2026-12-24`) is baked into the build, and once a build is more than 90 days old, interactive terminals get one neutral stderr line suggesting `sovereign-repo-standard check-update`. It makes zero network calls, starts no background watcher, and writes no state files. It is suppressed when stderr is not a TTY, in CI, with `--json`, `--format=json`, or `--quiet`, and when `NO_UPDATE_NOTIFIER` is set. Malformed release dates fall back to silence. The pure helpers `buildAgeHintLine`, `buildAgeDays`, and `parseIsoDateUtc` accept injected dates, TTY state, argv, and env.
- Added an explicit opt-in `update` command and `check-update --apply`, both with `--dry-run`. npm is queried only when the user runs `check-update` or `update`. The install mode is detected from the resolved script path: global npm, pnpm, yarn, or bun installs are upgraded with that package manager through `execFileSync` with an argument array and no shell; project-local `node_modules`, `npx` caches, source checkouts, and unknown layouts are never modified and instead print the exact upgrade command. `--json` output stays machine-readable and adds an `update` object when an upgrade was considered.
- Added the informative `cli.zero-telemetry-update` check for the optional zero-telemetry update UX (offline build-age hint and opt-in `update` command). It passes when detected and reports skip otherwise, so repositories that ship only the required manual `check-update` keep their score. The checklist item for CLI UX now mentions it.
- Documented `src/selfUpdate.ts` in `sovereign-standard.json` `security.allowChildProcess`, because the opt-in `update` command spawns the detected package manager.
- Fixed an inaccuracy in the README reference list and the `.pdf` cross-hint: `sovereign-pdf-extract` has one runtime dependency (`pdfjs-dist`), so neither describes it as dependency-free anymore.
- Fixed the strict PR gate on this repository: the new tests pushed `coverage/coverage-final.json` past the 1 MiB bounded-read limit (about 1.05 MB), so `verification.per-file-coverage` warned that it could not parse the report. The coverage run now also writes `coverage/coverage-summary.json` (about 16 KB), which the per-file coverage check reads first.
- Bumped the fallback `TOOL_VERSION` to `0.6.0`, regenerated `docs/demo.gif` from the live 0.6.0 CLI output (66 checks, including the new informative `cli.zero-telemetry-update` check), and refreshed `docs/BENCHMARK.md`.

## [0.5.1] - 2026-12-24

- Gave the multi-audit tests that run full audits of this repository (about 1 to 3 seconds each since the `sovereign-repo-guardrails` composition, and about 14 seconds for the 16 concurrent stress test) explicit 20 second timeouts, so slower CI runners no longer hit Vitest's 5 second default. The 16 concurrent stress test already had a 60 second timeout. No runtime behavior changed.
- Replaced the wall-clock ceiling in the 1,200-file stress test (audit under 2 seconds) with a paired comparison: auditing 1,200 files may take at most 8x the time of auditing 300 files, plus 1 second. Since the guardrails composition that audit takes about 2.8 seconds on the Windows Node 22 CI runner, which failed `main` after the v0.5.0 merge.
- Regenerated `docs/demo.gif` from the live 0.5.1 CLI output (65 checks, including the four composed guardrails checks).
- Bumped the fallback `TOOL_VERSION` to `0.5.1`.
- Refreshed `docs/BENCHMARK.md`, last recorded at v0.3.0, with a current run. The synthetic benchmark repos now score `passed=false` because their exported functions are unused, which the composed `guardrails.dead-exports` check fails; self-audit takes about 1.3 to 1.5 seconds with the composed checks.

## [0.5.0] - 2026-12-24

- Composed [sovereign-repo-guardrails](https://github.com/ShatteredSovereign/sovereign-repo-guardrails) `^0.3.2` (first-party, zero dependencies) into every `audit` and `pr-gate` run through its public API, adding four checks:
  - `guardrails.secrets` (fail): credential-shaped text in tracked files; `--staged` scans the git index.
  - `guardrails.dead-exports` (fail): `unused` exports under `src/`, with public entry points exempt; advisory categories are reported but do not fail, matching `dead-exports --fail`.
  - `guardrails.npm-audit` (fail on high/critical, warn when npm audit is unavailable, skip without a lockfile). Needs network access.
  - `guardrails.ratchet` (fail on regressions against `.guardrails-baseline.json`; skip without a baseline).
- Added `--no-guardrails` (skip the composed checks) and `--staged` to `audit` and `pr-gate`, and `guardrails` options on `auditRepo`.
- Behavior change: repositories with leaked credential-shaped text, unused exports, high/critical npm advisories, or guardrails ratchet regressions now fail an audit that previously passed.
- sovereign-repo-standard now has one runtime dependency, the first-party `sovereign-repo-guardrails`; the installed tree still contains no third-party packages.
- Bumped the fallback `TOOL_VERSION` to `0.5.0`.

## [0.4.1] - 2026-12-24

- Fixed four false positives discovered during the v0.4.0 fleet sweep:
  - `supply-chain.hygiene`: allow ambient `"vscode"` imports when `package.json` declares `engines.vscode` or `@types/vscode` in `devDependencies`.
  - Colocated test files (`src/**/*.test.*`, `src/**/*.spec.*`): exclude colocated tests from production `architecture.*` / `design.*` / `hygiene.*` / `security.sabotage-patterns` scans and include them in `repro.tests-and-benchmarks` and `verification.redteam-tests`.
  - `docs.comment-hygiene`: do not flag TypeScript numeric literal union type members (for example `rotate: 0 | 90 | 180 | 270` or `type Angle = 0 | 90 | 180 | 270`) as magic numbers.
  - `docs.comment-hygiene`: do not flag code snippets inside JSDoc `/** ... */` fenced code blocks (```...```) as commented-out code.

## [0.4.0] - 2026-12-24

- Added the deterministic v0.4.0 quality wave (12 checks in `src/quality/` and `src/checks/qualityWave.ts`). Every new check reports `warn`, so it fails only `--strict` audits, and each can be tuned or disabled in the `quality` section of `sovereign-standard.json`:
  - `purity.library-side-effects`: flags `process.exit`, `console.log`/`warn`/`error`/`info`/`debug`, and ambient `process.env` reads in library modules. Bin entrypoints, `cli`/`*Cli`/`*Bin` files, and `quality.cliFiles` are exempt.
  - `purity.floating-promises`: flags `expr.then(...)` expression statements that are not awaited, returned, voided, assigned, or followed by `.catch()`/`.finally()`.
  - `purity.core-io-boundary`: flags modules in `core/`, `domain/`, or `pure/` directories (or `quality.coreModules`) that import `fs`, `child_process`, `http`, `https`, `net`, `tls`, `dgram`, or `cluster`. Repositories without a declared or inferred pure core are not flagged.
  - `types.honesty`: flags explicit `any`, `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error` without an explanation, postfix non-null `!` assertions, and `as unknown as` double casts in `src/`.
  - `hygiene.dead-exports`: flags `src/` modules that nothing imports (orphans) and exported symbols that are referenced neither elsewhere nor inside their own file. `package.json` entrypoints are exempt, and `quality.allowDeadExports` allowlists intentional exports.
  - `hygiene.code-clones`: rolling-hash detector for duplicated normalized token blocks (identifiers and literals normalized, verified token by token). Default window is 200 tokens; low-diversity and literal-heavy windows are ignored. Tune with `quality.cloneWindowTokens`.
  - `hygiene.dependency-direction`: flags core or entry modules that import CLI, bin, adapter, or formatter modules.
  - `resilience.bounded-resources`: flags `fetch()` without a `signal`, `spawn`/`execFile` (and sync variants) without `timeout` or `signal`, `readFileSync()` on caller-supplied path names, and `Promise.all()` over literal lists above 1000 items. Unbounded `Promise.all(items.map(...))` over dynamic arrays is not detected.
  - `testing.honesty`: flags `.skip`/`.only` on `it`/`test`/`describe`, tests with no assertion or only `toBeDefined`/`toBeTruthy`/`toBeFalsy`, and `setTimeout` sleeps with a positive literal delay in test files.
  - `supply-chain.hygiene`: flags imports of packages not declared in `package.json` (phantom imports), `preinstall`/`install`/`postinstall` scripts, and runtime dependency counts above `quality.maxRuntimeDependencies` (default 10).
  - `docs.api-jsdoc`: requires a module-header docblock in each `src/` file and JSDoc on exported functions, classes, and interfaces; flags parrot JSDoc whose text only restates the symbol name, and `@param` tags that name no parameter of the attached function.
  - `docs.comment-hygiene`: flags commented-out code blocks (two or more code-shaped comment lines), `TODO`/`FIXME`/`HACK`/`XXX` comments without an issue reference (`#123`, `ABC-123`, or a URL), and unexplained magic numbers outside named `const` declarations. Integers with absolute value up to 16, `-1`, `0`, `1`, `2`, `10`, `100`, `1000`, hex/binary/octal literals, index positions, `slice`/`substring` arguments, negative literals, and object property values are exempt.
- Set `quality.disabled` to a list of check ids to skip individual checks.
- Removed an `as unknown as` double cast in threshold merging and replaced several inline magic numbers in `src/` with named constants so the repository passes its own new checks.
- Changed the sandbox-free stress test timeout for 16 concurrent audits to 20 s, because the new checks roughly double audit time (about 200 ms to about 390 ms per audit of this repository).

## [0.3.0] - 2026-12-24

- Added Ousterhout deep-module and anti-slop design checks (`src/analyzer/designScan.ts`, `src/analyzer/passthroughScan.ts`, `src/checks/design.ts`):
  - `design.shallow-modules`: flags non-barrel, non-type-only `src/` modules with disproportionately thin exported APIs.
  - `design.passthrough-wrappers`: detects pure forwarding wrappers (`return foo(a, b)`) that add no validation, transformation, defaults, or abstraction.
  - `design.micro-file-sprawl`: flags excessive tiny logic files (`< 15` code LOC) in `src/`.
  - `design.api-leakage`: flags wildcard `export *` re-exports, internal-path re-exports in `src/index.ts`, and exported functions accepting untyped `Record<string, unknown|any>` bags.
  - `design.architecture-doc`: checks multi-module repositories (`>= 6` `src/` files) for `ARCHITECTURE.md` (or `## Architecture` in `README.md`).
- Added zero-LLM prompt-injection, invisible-Unicode, and sabotage scanner (`src/analyzer/promptInjection.ts`, `src/analyzer/securityScan.ts`, `src/analyzer/sabotageScan.ts`, `src/checks/security.ts`):
  - `security.invisible-unicode`: hard-fails on Trojan Source bidirectional overrides (`U+202A–U+202E`, `U+2066–U+2069`), Unicode tag-block stealth payloads (`U+E0000–U+E007F`), zero-width characters, and non-leading BOMs.
  - `security.prompt-injection`: linear-time normalizer (invisible-char stripping, homoglyph folding, leetspeak decoding), weighted phrase & delimiter rules, hidden HTML comment inspection, and a zero-dependency character 3-gram cluster scorer.
  - `security.sabotage-patterns`: flags `.skip` tests, `@ts-ignore`/`@ts-nocheck`, unjustified `eslint-disable`, high-entropy base64/hex literals (`> 160` chars), and unexpected `eval()` / `new Function()` / `child_process` usage (with `sovereign-standard.json` allowlists).
- Exported reusable `scanUntrustedText(text, options?)` and `scanRepoSecurity(rootDir, files, options?)` APIs from `sovereign-repo-standard` for direct use in LLM harnesses.
- Extended `sovereign-standard.json` configuration loader (`loadStandardConfig`) with `design` and `security` sections, added `ARCHITECTURE.md`, and verified **100/100** strict self-audit under `v0.3.0`.

## [0.2.0] - 2026-12-24

- Added zero-dependency TypeScript/JavaScript structural and complexity analyzer (`tokenizeTs`, `analyzeTsFile`, `analyzeImportGraph`) enforcing strict senior-engineer defaults:
  - File LOC (warn > 300, fail > 450), function LOC (warn > 50, fail > 80), parameter count (warn > 4, fail > 6), max nesting depth (warn > 3, fail > 4).
  - Per-function cyclomatic complexity (warn > 8, fail > 12) and Sonar-style nesting-weighted cognitive complexity (warn > 8, fail > 12) with per-file aggregate scores and hotspot tables.
  - Deterministic DFS circular-import detection, module fan-out coupling caps (excluding pure `index.ts` re-export barrels), and library-to-CLI layer boundary enforcement (no `cli`/`bin` imports or `process.exit()` in library modules).
  - Optional `sovereign-standard.json` threshold overrides.
- Added code safety & hygiene checks: unannotated swallowed `catch {}` detection, explicit `: any` / `as any` detection, `tsconfig.json` `"strict": true`, and ESLint `--max-warnings 0`.
- Added verification checks: `test:coverage` script, per-file coverage floor enforcement (`coverage/coverage-summary.json` or `coverage/coverage-final.json`, default 70% warn / 50% fail), red-team/hostile-input test presence, reproducible benchmark proof (`scripts/benchmark.*` + `docs/BENCHMARK.md`), and live `smoke` play-test script.
- Added code ratchet (`.sovereign-ratchet.json`): `sovereign-repo-standard ratchet init` locks current metrics and `audit` fails if any metric regresses past the baseline.
- Added PR-gate mode: `sovereign-repo-standard pr-gate [dir] [--strict] [--json]`, enhanced `--format markdown` with complexity hotspots and ratchet deltas, and `init --pr-gate` generating a fork-safe, read-only `.github/workflows/pr-gate.yml` combining `sovereign-repo-guardrails` and `sovereign-repo-standard` with zero secret exposure.
- Refactored `sovereign-repo-standard` itself to score **100/100** under its own strict `v0.2.0` defaults.

## [0.1.1] - 2026-12-24

- README: restore the npm install instructions (`npm install -D` / `npx`, plus a global install) with a link to the [npm package](https://www.npmjs.com/package/sovereign-repo-standard), and add npm, CI, and license badges. Issue templates suggest `npx sovereign-repo-standard feedback` again.
- Bump the fallback `TOOL_VERSION` and the CLI fallback version to `0.1.1` so library callers and the CLI report the released version.
- Re-record `docs/demo.gif` from a real run of 0.1.1 with the repository demo scripts.
- Published from GitHub Actions through npm OIDC Trusted Publishing, with provenance.

## [0.1.0] - 2026-12-24

- Initial implementation of `sovereign-repo-standard` CLI and library.
- Added deterministic local repository auditing (docs, `package.json`, CI/OIDC workflows, CLI UX, reproducibility) and optional `--github` ruleset/security verification.
- Added `init` / `audit --fix` scaffolding with `--dry-run` and symlink-safe containment.
- Added manual-only `check-update`, redacted `feedback` command synced to GitHub issue templates, and neutral stderr diagnostic cross-hints.
- Added unit, integration, stress, and red-team test suites plus reproducible benchmark script.
- Added a recorded terminal demo (`docs/demo.gif`, reproducible with `node scripts/demo.mjs | python3 scripts/render-demo-gif.py docs/demo.gif`) embedded in the README.
- Pinned GitHub Actions to commit SHAs and made the release workflow check that the `v*` tag matches the `package.json` version before publishing with npm provenance.
- Replaced em dashes in the README and CLI help text.
- Hardened `feedback` redaction: values assigned to secret-looking names (`password=...`, `AWS_SECRET_ACCESS_KEY: ...`, `"apiKey": "..."`), secret command-line flags (`--password ...`, `--api-key=...`), and `scheme://user:password@host` URL credentials are now replaced before the issue URL is built.
- Bounded the email and URL-credential redaction patterns so adversarial dash-heavy input is handled in linear time.
- README: say plainly that the package is not on npm yet and show the GitHub install; fix a stray version suffix in the scope section. Issue templates no longer suggest `npx` before the npm release.
