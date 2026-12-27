# sovereign-repo-standard

[![npm](https://img.shields.io/npm/v/sovereign-repo-standard)](https://www.npmjs.com/package/sovereign-repo-standard)
[![CI](https://github.com/ShatteredSovereign/sovereign-repo-standard/actions/workflows/ci.yml/badge.svg)](https://github.com/ShatteredSovereign/sovereign-repo-standard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

TypeScript CLI and library that audits repositories for senior-grade architecture, Ousterhout deep-module design, zero-LLM prompt-injection & Trojan Source security, code-ratchet regressions, verification proof, and release hygiene, with one-command scaffolding and a fork-safe PR gate.

Built as the shared quality baseline behind the Sovereign public repository suite: no third-party runtime dependencies (its only runtime dependency is the first-party, zero-dependency [sovereign-repo-guardrails](https://github.com/ShatteredSovereign/sovereign-repo-guardrails), which every audit runs under the hood), deterministic JSON output, symlink-safe filesystem inspection, OIDC Trusted Publishing checks, and one-command scaffolding for missing repository standards. AI integrations in the suite are BYOK out of the box; optional enterprise or custom consultation is available at `inquiries@infinitesystems.org`. Cloud build environments are referred to as Grok Build.

![Terminal demo: self-audit scoring 100/100, auditing a minimal repo that fails with remediation hints, scaffolding the missing standard files with init and re-auditing, neutral cross-hints that point a .pdf input to sovereign-pdf-extract and the secrets command to sovereign-repo-guardrails, the benchmark and stress report, a feedback draft with a synthetic token and home path redacted, and the unit, stress and red-team tests passing](https://raw.githubusercontent.com/ShatteredSovereign/sovereign-repo-standard/main/docs/demo.gif)

Recorded from a real run of the built CLI. See [docs/BENCHMARK.md](docs/BENCHMARK.md) for the reproducible benchmark and hostile-input stress results.

## Reference Implementations

- [sovereign-mcp-auditor](https://github.com/ShatteredSovereign/sovereign-mcp-auditor) v0.4.1: MCP security audit for VS Code and Grok Build, with a read-only scan of MCP configs and local server source
- [sovereign-llm-stream-parsers](https://github.com/ShatteredSovereign/sovereign-llm-stream-parsers) v0.7.0: zero-dependency SSE stream parsers and tool-call accumulators for OpenAI, xAI, Anthropic, and Gemini streams
- [sovereign-ooxml-text-extract](https://github.com/ShatteredSovereign/sovereign-ooxml-text-extract) v0.4.0: dependency-free text extraction from .docx, .xlsx, and .pptx files, with zip-bomb protection
- [sovereign-repo-guardrails](https://github.com/ShatteredSovereign/sovereign-repo-guardrails) v0.5.0: secret scanner, unused export finder, npm audit summary, and code-smell ratchet, with SARIF output
- [sovereign-pdf-extract](https://github.com/ShatteredSovereign/sovereign-pdf-extract) v0.2.0: PDF text extractor with optional offline OCR and page citations, built on one runtime dependency (`pdfjs-dist`)
- [sovereign-file-intake](https://github.com/ShatteredSovereign/sovereign-file-intake) v0.2.0: dependency-free file intake router with magic-byte sniffing, safe text decoding, and mismatch and polyglot detection
- [sovereign-legacy-office-extract](https://github.com/ShatteredSovereign/sovereign-legacy-office-extract) v0.2.0: dependency-free text extractor for legacy Office (.doc, .xls, .ppt), RTF, and OpenDocument files
- [sovereign-model-router](https://github.com/ShatteredSovereign/sovereign-model-router) v0.2.0: zero-dependency LLM model router with deterministic complexity scoring and local-only privacy enforcement
- [sovereign-rag](https://github.com/ShatteredSovereign/sovereign-rag) v0.2.0: local RAG without embeddings or a vector database, with a cited knowledge graph and BM25 keyword search
- [sovereign-pdf-to-xlsx](https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx) v0.2.0: zero-dependency financial table harness that sanitizes, verifies math, and writes .xlsx files
- [sovereign-tax-export](https://github.com/ShatteredSovereign/sovereign-tax-export) v0.2.0: zero-dependency US tax-prep export adapters (.txf, UltraTax, CCH, Lacerte, Drake, Form 8949)

## Install

Requires Node.js `>=22.12.0`.

From [npm](https://www.npmjs.com/package/sovereign-repo-standard):

```sh
npm install -D sovereign-repo-standard
npx sovereign-repo-standard audit .
```

Or install it globally:

```sh
npm install -g sovereign-repo-standard
sovereign-repo-standard audit .
```

## Usage

### CLI

```sh
# Audit the current repository
sovereign-repo-standard audit .

# Deterministic JSON or SARIF 2.1.0 output (CI / GitHub Code Scanning)
sovereign-repo-standard audit . --json
sovereign-repo-standard audit . --format sarif
sovereign-repo-standard audit . --strict --sarif results.sarif

# PR diff mode: scope file-level source, architecture, and security checks to <ref>...HEAD
sovereign-repo-standard audit . --base origin/main --strict
sovereign-repo-standard pr-gate . --base origin/main --strict --sarif pr-gate.sarif

# Multi-root / extension packages: include every source root in scanning and the PR gate
sovereign-repo-standard audit . --roots src --extension-roots extensions/demo/src,packages/foo/src --strict
sovereign-repo-standard pr-gate . --extension-roots extensions/demo/src --strict

# Optional per-file TypeScript error baseline (zero-hide ratchet)
sovereign-repo-standard ratchet init . --per-file
sovereign-repo-standard audit . --per-file-ts-errors --strict

# Strictly zero-network local audit (skips guardrails.npm-audit)
sovereign-repo-standard audit . --offline --strict

# Scan staged content with the composed guardrails secret scan, or skip the guardrails checks
sovereign-repo-standard audit . --staged
sovereign-repo-standard audit . --no-guardrails

# Lock current architecture, complexity, and TypeScript error metrics into .sovereign-ratchet.json
sovereign-repo-standard ratchet init .
sovereign-repo-standard ratchet init . --per-file

# Scaffold missing standard files plus a fork-safe read-only PR-gate workflow
sovereign-repo-standard init . --owner YourOrg --pr-gate

# Scaffold missing standard files (preview first with --dry-run)
sovereign-repo-standard init . --owner YourOrg --dry-run
sovereign-repo-standard init . --owner YourOrg

# Audit and scaffold missing files in one pass
sovereign-repo-standard audit . --fix

# Optional online GitHub rulesets & security settings check (requires gh CLI)
sovereign-repo-standard audit . --github

# Print the full public-repo launch checklist
sovereign-repo-standard checklist

# Offline changelog delta (zero network calls; user-initiated only)
sovereign-repo-standard check-update --json
sovereign-repo-standard check-update --from 0.6.0 --to 0.7.0

# Local What's New notes after an update, dismiss them, or print the full changelog
sovereign-repo-standard whats-new
sovereign-repo-standard whats-new --dismiss
sovereign-repo-standard whats-new --all

# Explicit opt-in update: upgrades global installs only; previews with --dry-run
sovereign-repo-standard update --dry-run
sovereign-repo-standard update

# Draft a redacted bug report or feature request URL
sovereign-repo-standard feedback --type bug --title "Short summary"
```

### Zero-telemetry updates

Nothing runs in the background and nothing phones home. Two opt-in features help users stay current without telemetry:

- **Offline build-age hint**: the release date is baked into the build (`TOOL_RELEASE_DATE`). When a build is more than 90 days old, interactive terminals get one neutral line on stderr, for example `Note: sovereign-repo-standard 0.6.0 is over 90 days old. Run "sovereign-repo-standard check-update" for local release notes, or "sovereign-repo-standard update" to upgrade.` It makes zero network calls, starts no watcher, and writes no state file. It is suppressed when stderr is not a TTY, when `CI` is set, with `--json`, `--format=json`, or `--quiet`, and when `NO_UPDATE_NOTIFIER` is set.
- **Offline `check-update`**: `sovereign-repo-standard check-update` reads the local `CHANGELOG.md` and prints the aggregated multi-version delta from the current version to a newer changelog version. `--from`, `--to`, `--changelog`, and `--json` are supported. It never contacts npm.
- **Explicit `update` command**: `sovereign-repo-standard update` queries npm only because you ran it. It detects how the CLI was installed. Global npm, pnpm, yarn, or bun installs are upgraded with that package manager, spawned without a shell. Project-local `node_modules` installs, `npx` caches, source checkouts, and unknown layouts are never modified, so lockfiles stay untouched; the exact command to run is printed instead (`npm install -D sovereign-repo-standard@latest`, `npx sovereign-repo-standard@latest`, and so on). `--dry-run` previews the command without running it. With `--json`, the result adds an `update` object (`installMode`, `packageManager`, `upgradeCommand`, `applied`, `dryRun`).
- **What's New release notes**: `sovereign-repo-standard whats-new` shows unseen notes after an upgrade and keeps showing them until `whats-new --dismiss`. State lives in a local non-vault file; symlink, vault, `.env`, and other sensitive paths are refused. See [docs/CHANGELOG-STANDARD.md](docs/CHANGELOG-STANDARD.md).

Exit codes:
- `0`: audit passed (or command succeeded)
- `1`: audit failed (or update check failed)
- `2`: invalid CLI usage or unsupported input path

### Library API

```ts
import { auditRepo, formatReport, scaffoldRepo } from "sovereign-repo-standard";

const report = await auditRepo("./my-repo", { strict: true });
console.log(formatReport(report, "markdown"));

if (!report.passed) {
  const plan = scaffoldRepo("./my-repo", { owner: "YourOrg", dryRun: true });
  console.log(plan.actions);
}
```

## What It Audits

- **Architecture & Complexity (`src/`)**: pure TypeScript tokenizer, structural metrics, and local import-graph analyzer (zero runtime dependencies):
  - File LOC (warn > 300, fail > 450), function LOC (warn > 50, fail > 80), parameters (warn > 4, fail > 6), max nesting depth (warn > 3, fail > 4).
  - Cyclomatic complexity (warn > 8, fail > 12) and Sonar-style nesting-weighted cognitive complexity (warn > 8, fail > 12) with per-file aggregate scores and hotspot tables.
  - Deterministic DFS circular-import detection, module fan-out coupling (warn > 10, fail > 16), and layer boundaries (library modules cannot import `cli`/`bin` or call `process.exit()`).
  - Thresholds are configurable in `sovereign-standard.json`.
- **Code Safety & Hygiene**: unannotated empty `catch {}` blocks, explicit `: any` / `as any`, `tsconfig.json` `"strict": true`, and ESLint `--max-warnings 0`.
- **Ousterhout Deep-Module & Anti-Slop Design (`design.*`)**: flags shallow modules with disproportionately thin exported APIs, pure pass-through wrapper functions, micro-file sprawl (`< 15` code LOC), public-API leakage (wildcard `export *` or untyped `Record<string, unknown>` bags), and missing `ARCHITECTURE.md` in multi-module repos (`>= 6` modules).
- **Zero-LLM Security & Anti-Sabotage (`security.*`)**: hard-fails on Trojan Source bidirectional overrides (`U+202A–U+202E`, `U+2066–U+2069`), Unicode tag-block stealth chars (`U+E0000–U+E007F`), zero-width characters, prompt-injection / AI-reviewer hijack directives (normalized for homoglyphs, leetspeak, hidden HTML comments, and fuzzy character 3-gram clusters), and sabotage patterns (`.skip` tests, `@ts-ignore`/`@ts-nocheck`, unjustified `eslint-disable`, high-entropy obfuscated blobs, unexpected `eval`/`Function`/`child_process`). Also exported directly as `scanUntrustedText(text)` for LLM harnesses.
- **v0.4.0 Quality Wave**: 12 deterministic checks, each reported as a warning that fails `--strict`:
  - Purity: `purity.library-side-effects` (no `process.exit`, console output, or `process.env` in library modules), `purity.floating-promises` (unhandled `.then()` statements), and `purity.core-io-boundary` (`core/`, `domain/`, `pure/` modules must not import filesystem, process, or network built-ins).
  - Type honesty: `types.honesty` flags `any`, `@ts-ignore`/`@ts-nocheck`, unexplained `@ts-expect-error`, non-null `!`, and `as unknown as`.
  - Structure: `hygiene.dead-exports` (unused exports and orphan modules), `hygiene.code-clones` (duplicated normalized token blocks, default 200 tokens), and `hygiene.dependency-direction` (core importing CLI/adapter/formatter modules).
  - Resilience: `resilience.bounded-resources` flags `fetch` without `signal`, `spawn`/`execFile` without `timeout`/`signal`, unbounded caller-path `readFileSync`, and huge literal `Promise.all` lists.
  - Tests: `testing.honesty` flags `.skip`/`.only`, assertion-free or weak-only tests, and real `setTimeout` sleeps.
  - Supply chain: `supply-chain.hygiene` flags phantom imports, install lifecycle scripts, and runtime dependencies above the budget (default 10).
  - Documentation: `docs.api-jsdoc` requires module headers and JSDoc on exported functions, classes, and interfaces, and flags parrot comments and stale `@param` tags. `docs.comment-hygiene` flags commented-out code, TODO/FIXME/HACK comments without an issue reference, and unexplained magic numbers.

- **Composed sovereign-repo-guardrails checks (`guardrails.*`, v0.5.0)**: every `audit` and `pr-gate` run also calls the public API of [sovereign-repo-guardrails](https://github.com/ShatteredSovereign/sovereign-repo-guardrails) `^0.5.0`, so one audit catches guardrails issues too. No rule is reimplemented here; each check uses the same pass/fail rule as the guardrails CLI:
  - `guardrails.secrets` (**fail**): credential-shaped text in git-tracked files (every file when the target is not a git work tree). Findings name file, line, and kind, never the matched text. `--staged` scans the git index instead, as a pre-commit hook would.
  - `guardrails.dead-exports` (**fail**): exports under `src/` that nothing uses (`unused`). Public entry points (`exports`, `main`, `bin`, mapped from `dist/` to `src/`, plus `src/index.ts`, `src/bin.ts`, `src/cli.ts`) are exempt. Advisory categories (`tests-only`, `own-file-only`, `command-only`) are counted in the message but do not fail, matching `dead-exports --fail`. Skipped when there is no `src/` or no TypeScript 5/6 compiler API is resolvable. Fails when guardrails cannot read every tracked source file (missing or unreadable files, unreadable directories, or a `git ls-files` error).
  - `guardrails.npm-audit` (**fail** on high or critical advisories, matching the default `--fail-on high`; **warn** when `npm audit` cannot run, for example offline; **skip** when `--offline` is passed or without a `package-lock.json`). This check runs `npm audit`, so it contacts the npm advisory endpoint unless `--offline` or `--no-guardrails` is set.
  - `guardrails.ratchet` (**fail** when a smell count rises above `.guardrails-baseline.json`, or when that file is malformed; **skip** when there is no baseline).
  - `--no-guardrails` skips all four checks (reported as `skip`); `--offline` skips only `guardrails.npm-audit` for a strictly zero-network local audit. `auditRepo(dir, { offline, baseRef, guardrails: { disabled, staged, offline, auditRunner } })` exposes these options to library callers.

- **Verification & Ratchet**: `test:coverage` script, per-file line coverage floor when coverage JSON is present (warn < 70%, fail < 50%), red-team/hostile-input tests, reproducible `scripts/benchmark.*` + `docs/BENCHMARK.md` evidence, live `smoke` play-test script, `.sovereign-ratchet.json` no-regression checks, optional aggregate or per-file TypeScript error baselines (`ratchet.ts-errors`), fail-closed coverage of explicitly configured roots/tsconfig/inputs (`verification.configured-inputs`), and deterministic institutional failure-mode gates documented in the [Failure-Mode Registry](docs/FAILURE_MODES.md). Across the 31 registry entries (`FM-001`–`FM-031`), **8 are enforced by shipped automated checks** (`FM-001`–`FM-005`, `FM-012`, `FM-014`, `FM-015`), **2 are partially automated / static-signal checks** (`FM-010`, `FM-019`), **12 are marked Candidate** (not yet automated), and **9 are hostile-reviewer / architecture gates**.
- **Source sink checks (`security.shell-injection`, `security.prototype-pollution`)**: `security.shell-injection` (`FM-010`) flags `child_process` `exec`/`execSync` calls whose command is not a static string literal or no-substitution template literal, and `spawn`/`spawnSync`/`execFile`/`execFileSync`/`fork` calls with `shell` set to anything other than `false`; annotate a reviewed exception with `// shell-injection-ok: <reason>`. `security.prototype-pollution` (`FM-014`) flags direct `Object.prototype`/`__proto__` mutation and unguarded dynamic property writes keyed by `for...in`, `Object.keys`/`Object.entries`/`Object.getOwnPropertyNames`/`Reflect.ownKeys` iteration, or recursive merge/deep-set parameters; annotate a reviewed exception with `// prototype-pollution-ok: <reason>`. Both scan `src/` (excluding tests and declaration files) and fail closed on unreadable or truncated source files.
- **Type-aware & Packaging Checks (76 checks total)**:
  - `types.floating-promises`: uses the optional `typescript` peer dependency's `TypeChecker` to flag unhandled floating promises (async calls and Thenables discarded as bare statements; annotate intentional fire-and-forget with `void` or `// floating-promise-ok: <reason>`). Gracefully skips when `typescript` is not installed.
  - `tsconfig.json` `paths` alias resolution: resolves aliased local imports (such as `@/*`) in circular-import, module-coupling, and layer-boundary analysis.
  - `package.exports-targets`: deterministic `publint`/`attw`-style verification of `package.json` `exports`, `main`, `types`, `bin`, and `files`. It catches broken built targets, missing `.d.ts` declarations, `"types"` ordered after runtime conditions, targets omitted from `"files"`, and ESM/CJS condition mismatches.
  - **SARIF 2.1.0 & PR diff mode**: `--format sarif` / `--sarif <path>` emits valid SARIF 2.1.0 JSON for GitHub Code Scanning; `--base <ref>` scopes file-level source, architecture, and security checks to files changed in `<ref>...HEAD` (with strict ref validation against option/shell injection).

- **Docs & Issue Templates**: `README.md` (usage/install presence), `LICENSE`, `SECURITY.md` (private vulnerability reporting), `CONTRIBUTING.md`, `CHANGELOG.md` (Keep a Changelog `## [X.Y.Z] - YYYY-MM-DD` headers), `.github/ISSUE_TEMPLATE/{bug_report,feature_request,config}.yml`.
- **`package.json` Hygiene**: metadata, `engines.node`, `files` allowlist, `exports`, verification scripts, lean runtime dependency count, and zero `preinstall`/`install`/`postinstall` hooks.
- **CI & OIDC Workflows**: cross-platform `ci.yml`, OIDC Trusted Publishing (`id-token: write`, no legacy `NPM_TOKEN`), explicit `permissions:`, deterministic `npm ci`, GitHub Actions pinned to full 40-character commit SHAs (`docker://` images by `@sha256:` digest; `FM-015`), and least-privilege top-level `permissions:` (no top-level `write-all` or `<scope>: write`; write scopes only at job level), and inline secret literal detection.
- **CLI UX & Reproducibility**: `--json`, manual `check-update`, `feedback` support, plus the informative `cli.zero-telemetry-update` check (optional offline build-age hint and opt-in `update` command; reported as skip, never warn, when absent) for CLI packages, automated tests, reproducible benchmark/stress coverage, `.gitignore`, and `.editorconfig`.
- **Optional GitHub Metadata (`--github`)**: verifies Secret Scanning, Push Protection, and active branch + tag rulesets via `gh api`.

### Library API: Changelog delta & What's New

```ts
import {
  checkUpdateFromChangelog,
  formatChangelogDelta,
  dismissWhatsNew,
  shouldShowWhatsNew,
} from "sovereign-repo-standard";

const delta = checkUpdateFromChangelog(changelogMarkdown, "0.1.0", "0.3.2");
console.log(formatChangelogDelta(delta, { format: "markdown" }));

if (shouldShowWhatsNew(statePath, "0.3.2")) {
  dismissWhatsNew(statePath, "0.3.2");
}
```

`computeChangelogDelta` also accepts an array of GitHub Release objects (`{ tag_name, body, published_at }`). These helpers never phone home.

### Library API: Pre-LLM Untrusted Text Scanning

```ts
import { scanUntrustedText } from "sovereign-repo-standard";

const result = scanUntrustedText(extractedDocumentText);
if (!result.safe) {
  console.error("Blocked untrusted payload:", result.findings);
}
// Use result.sanitizedText with invisible/bidi/tag Unicode stripped
```

### Configuration (`sovereign-standard.json`)

```json
{
  "thresholds": { "fileLoc": { "warn": 300, "fail": 450 } },
  "design": { "minMicroFileLoc": 15, "minModulesForArchitectureDoc": 6 },
  "security": {
    "allowChildProcess": ["src/checks/github.ts"],
    "ignorePromptInjectionPaths": ["test/redteam.test.ts"]
  },
  "quality": {
    "cliFiles": [],
    "coreModules": [],
    "allowDeadExports": [],
    "disabled": [],
    "cloneWindowTokens": 200,
    "maxRuntimeDependencies": 10,
    "enforceCoreIoBoundary": true
  },
  "roots": ["src"],
  "extensionRoots": ["extensions/demo/src", "packages/foo/src"],
  "tsconfig": "tsconfig.json",
  "inputs": ["ARCHITECTURE.md"],
  "ratchet": { "tsErrors": "per-file" }
}
```

`roots`, `extensionRoots`, `tsconfig`, `inputs`, and `ratchet.tsErrors` are optional. When they are omitted, scanning stays rooted at `src/` and existing aggregate ratchets keep working. Paths are stored and compared as POSIX relative paths so Windows, macOS, and Linux agree.

#### Incremental adoption

Existing repositories can adopt these gates one step at a time:

1. Keep the current pin and config. Default `src/` scanning and architecture ratchets are unchanged.
2. Run `ratchet init` to record an aggregate TypeScript error count alongside architecture metrics. Legacy `.sovereign-ratchet.json` files without `tsErrorCount` skip `ratchet.ts-errors`. Ordinary audits measure TypeScript errors only after that baseline exists, so existing pins keep their previous audit cost.
3. Opt in to the zero-hide per-file baseline with `ratchet init --per-file` or `"ratchet": { "tsErrors": "per-file" }`. Each file may only stay equal or decrease; a new file starts at `0`.
4. List every package or extension directory in `extensionRoots` / `--extension-roots` so complexity, TypeScript, and PR-gate coverage include those trees. A missing or empty configured root fails `verification.configured-inputs` instead of reporting a false green.

#### Per-file TypeScript error baseline

Aggregate mode compares only the total error count. Per-file mode stores:

```json
{ "src/a.ts": 1, "src/b.ts": 0 }
```

If File A drops from 1 error to 0 and File B rises from 0 to 1, the aggregate total stays `1 === 1` and aggregate mode still passes. Per-file mode fails and names `src/b.ts` with the baseline and current counts. Re-run `ratchet init --force --per-file` to tighten the baseline after files improve.

## Benchmarks & Stress Results

Run the reproducible benchmark and hostile-input stress suite:

```sh
npm run benchmark
```

See [docs/BENCHMARK.md](docs/BENCHMARK.md) for measured timings, peak memory, and hostile-input results.

## Scope & Known Limits

- The v0.4.0 quality-wave checks are lexical and token-based (`purity.floating-promises` only sees `.then()` chains). When the optional `typescript` peer dependency is installed, `types.floating-promises` runs the real TypeScript `TypeChecker` to catch unawaited async calls and Thenables too. Clone detection compares normalized tokens, so boilerplate under 200 tokens is intentionally ignored.

- **Not a git-history secret scanner**: `workflows.no-leaked-secrets` checks workflow YAML files for obvious hardcoded token prefixes, not full repository history or entropy scanning. Since v0.5.0 every audit runs the [sovereign-repo-guardrails](https://github.com/ShatteredSovereign/sovereign-repo-guardrails) secret scan (`guardrails.secrets`), which reads current files, not git history; it inherits that scanner's documented limits (for example encoded or split keys).
- **Static YAML & source heuristics**: workflow and CLI checks intentionally avoid executing untrusted repository code or heavy YAML/AST parsers so auditing untrusted repos stays fast, dependency-free, and safe against ReDoS. Unusual YAML anchors or dynamically constructed CLI flags may require manual review.
- **Deterministic static analysis, not full semantic review**: structural complexity, Ousterhout design heuristics, invisible-Unicode detection, and multi-signal/n-gram prompt-injection scanning block stealth attacks, slop, and sabotage deterministically without an LLM, but a polite, syntactically clean PR that subtly breaks domain logic with ordinary prose still requires tests and human/semantic review.
- **Network behavior & `--offline` mode**: `init`, `ratchet`, `checklist`, `check-update`, `whats-new`, and the offline build-age hint make zero network calls. `update` contacts npm only when manually invoked. During `audit` and `pr-gate`, every local check is offline **except** `guardrails.npm-audit` (which invokes `npm audit` against the npm advisory endpoint when `package-lock.json` is present) and optional `--github` (which queries GitHub via `gh`). Pass `--offline` (or `--no-guardrails`) for a strictly zero-network local audit (`--offline` cannot be combined with `--github`).

## Star & Feedback

If `sovereign-repo-standard` is useful to you, please consider starring the repository on GitHub or filing a bug report / feature request via `sovereign-repo-standard feedback`.


## Style Guide

See [docs/STYLE-GUIDE.md](docs/STYLE-GUIDE.md) for the shared Sovereign public repository brand, README, CLI, and quality-gate conventions.

## License

MIT. See [LICENSE](LICENSE).
