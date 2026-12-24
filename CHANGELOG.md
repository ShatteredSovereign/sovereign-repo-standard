# Changelog

All notable changes to `sovereign-repo-standard` are documented here.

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
