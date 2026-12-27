# Sovereign Public Repo Style Guide

Consistent presentation, CLI ergonomics, and brand standards across every public `ShatteredSovereign/sovereign-*` repository. Enforced alongside automated code, complexity, Ousterhout deep-module, and zero-LLM security gates in `sovereign-repo-standard`.

## 1. Visual & Brand Identity (Standalone Public Suite)
- **Standalone public palette:** Public `sovereign-*` repos, docs, and terminal demo recordings use a clean, high-contrast dark technical palette of their own (charcoal/slate surface, crisp neutral foreground, muted steel borders, emerald pass / amber warn / crimson fail semantic status colors). Keep public visuals self-contained; do not inherit private internal product assets, names, or theme packages.
- **No premature UI library:** Libraries and CLIs stay zero-dependency TypeScript. A standalone public `sovereign-ui` component library will be extracted only once two public UI repositories need shared components, with its own public token set.
- **Demo GIFs (`docs/demo.gif`):** Every public CLI or tool ships a crisp, reproducible terminal or UI demo GIF recorded against real benchmark/stress outputs (no mocked output, no marketing fluff).

## 2. README Structure & Hub Links
Every public repository `README.md` follows the same scan-friendly order:
1. Plain `# sovereign-<name>` title and a one-sentence literal description of what it does (no hype, no "revolutionary" claims, no unverified line-count boasts).
2. Badge row in consistent order: CI status, npm version (if published), license (`MIT`), Node engine floor (`>=22.12.0`).
3. Demo GIF (`docs/demo.gif`) or concise quick-start code block.
4. **Install / Quick Start** (`npx` / `npm install` commands verified against live npm).
5. **What It Checks / Capabilities** (concise table or bullet list).
6. **Benchmarks & Security** (reproducible numbers with command to re-run locally).
7. **Links & Ecosystem** pointing back to the hub (`https://github.com/ShatteredSovereign`) and sibling repos where relevant.

## 3. CLI Output & Ergonomics
- **Clean machine output:** `--json` writes valid JSON to `stdout` with zero banners, spinners, or warnings on `stdout`.
- **Interactive help & feedback:** Interactive `--help` and `feedback` subcommands include clean GitHub Star and pre-redacted Issue/Feedback URLs; stay completely silent in CI, piped output, or `--json` mode.
- **Diagnostic cross-hints:** Emit neutral, factual hints pointing to a sibling `sovereign-*` repo **only** on real unsupported-input or format-mismatch error paths (`stderr` / error objects only — never `stdout`, never happy paths, never `postinstall`).
- **Manual-only update checks:** Update checks run only when explicitly invoked (`check-update`), never silently on startup or install.
- **Changelog & What's New:** Keep `CHANGELOG.md` in Keep a Changelog form (`## [X.Y.Z] - YYYY-MM-DD`) with `Features`, `Bug fixes`, `Tax-law updates` / `Standards`, and `Changed` sections. Manual offline `check-update` prints the local release-notes delta. First-launch What's New state stays in a local file, is dismissible, refuses symlink/vault/secret paths, and never phones home. See [CHANGELOG-STANDARD.md](CHANGELOG-STANDARD.md).
- **Fail-closed CLI flags:** Unknown `--flag` or `-f` values, missing option values, extra positionals, and trailing arguments after `--help` / `--version` print a stderr error and exit `2`.
- **Pure npm libraries:** Zero `postinstall` banners or console noise.

## 4. Voice & Copy Rules
- Direct, literal, technical prose: state what the code does, its limits, and how to verify it.
- No corporate boilerplate, no em-dash overuse, no hashtag stuffing on X, and no invented metrics.

## 5. Quality & Security Gate (Zero Bypass)
- Every PR — whether from maintainers, agents, or outside contributors — runs `sovereign-repo-standard` + `sovereign-repo-guardrails` via `.github/workflows/pr-gate.yml` with zero bypass actors on protected branches.
- Strict self-audit target: **100/100** (0 failed, 0 warnings), zero ESLint warnings, per-file coverage floors, and verified OIDC Trusted Publishing with Sigstore SLSA provenance for npm packages.
