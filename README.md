# sovereign-repo-standard

[![npm](https://img.shields.io/npm/v/sovereign-repo-standard)](https://www.npmjs.com/package/sovereign-repo-standard)
[![CI](https://github.com/ShatteredSovereign/sovereign-repo-standard/actions/workflows/ci.yml/badge.svg)](https://github.com/ShatteredSovereign/sovereign-repo-standard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Dependency-free TypeScript CLI and library that encodes, audits, and scaffolds repositories against a senior-grade open-source release standard.

Built as the shared quality baseline behind the Sovereign public repository suite: zero runtime dependencies, deterministic JSON output, symlink-safe filesystem inspection, OIDC Trusted Publishing checks, and one-command scaffolding for missing repository standards.

![Terminal demo: self-audit scoring 100/100, auditing a minimal repo that fails with remediation hints, scaffolding the missing standard files with init and re-auditing, neutral cross-hints that point a .pdf input to sovereign-pdf-extract and the secrets command to sovereign-repo-guardrails, the benchmark and stress report, a feedback draft with a synthetic token and home path redacted, and the unit, stress and red-team tests passing](https://raw.githubusercontent.com/ShatteredSovereign/sovereign-repo-standard/main/docs/demo.gif)

Recorded from a real run of the built CLI. See [docs/BENCHMARK.md](docs/BENCHMARK.md) for the reproducible benchmark and hostile-input stress results.

## Reference Implementations

- [sovereign-mcp-auditor](https://github.com/ShatteredSovereign/sovereign-mcp-auditor) v0.3.1: MCP server security auditor
- [sovereign-llm-stream-parsers](https://github.com/ShatteredSovereign/sovereign-llm-stream-parsers) v0.6.0: zero-dependency LLM stream parsers
- [sovereign-ooxml-text-extract](https://github.com/ShatteredSovereign/sovereign-ooxml-text-extract) v0.3.0: dependency-free OOXML text extractor
- [sovereign-repo-guardrails](https://github.com/ShatteredSovereign/sovereign-repo-guardrails) v0.3.2: pre-commit & git-history secret guardrails
- [sovereign-pdf-extract](https://github.com/ShatteredSovereign/sovereign-pdf-extract) v0.1.1: dependency-free PDF text extractor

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

# Deterministic JSON output (CI / automation)
sovereign-repo-standard audit . --json

# Strict mode (warnings also fail with exit code 1)
sovereign-repo-standard audit . --strict

# Scaffold missing standard files (preview first with --dry-run)
sovereign-repo-standard init . --owner YourOrg --dry-run
sovereign-repo-standard init . --owner YourOrg

# Audit and scaffold missing files in one pass
sovereign-repo-standard audit . --fix

# Optional online GitHub rulesets & security settings check (requires gh CLI)
sovereign-repo-standard audit . --github

# Print the full public-repo launch checklist
sovereign-repo-standard checklist

# Manual-only update check (zero automatic/background network calls)
sovereign-repo-standard check-update --json

# Draft a redacted bug report or feature request URL
sovereign-repo-standard feedback --type bug --title "Short summary"
```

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

- **Docs & Issue Templates**: `README.md` (usage/install presence), `LICENSE`, `SECURITY.md` (private vulnerability reporting), `CONTRIBUTING.md`, `CHANGELOG.md`, `.github/ISSUE_TEMPLATE/{bug_report,feature_request,config}.yml`.
- **`package.json` Hygiene**: metadata, `engines.node`, `files` allowlist, `exports`, verification scripts, lean runtime dependency count, and zero `preinstall`/`install`/`postinstall` hooks.
- **CI & OIDC Workflows**: cross-platform `ci.yml`, OIDC Trusted Publishing (`id-token: write`, no legacy `NPM_TOKEN`), explicit `permissions:`, deterministic `npm ci`, pinned GitHub Actions (no `@main`/`@latest`), and inline secret literal detection.
- **CLI UX & Reproducibility**: `--json`, manual `check-update`, `feedback` support for CLI packages, automated tests, reproducible benchmark/stress coverage, `.gitignore`, and `.editorconfig`.
- **Optional GitHub Metadata (`--github`)**: verifies Secret Scanning, Push Protection, and active branch + tag rulesets via `gh api`.

## Benchmarks & Stress Results

Run the reproducible benchmark and hostile-input stress suite:

```sh
npm run benchmark
```

See [docs/BENCHMARK.md](docs/BENCHMARK.md) for measured timings, peak memory, and hostile-input results.

## Scope & Known Limits

- **Not a git-history secret scanner**: `workflows.no-leaked-secrets` checks workflow YAML files for obvious hardcoded token prefixes, not full repository history or entropy scanning. Use [sovereign-repo-guardrails](https://github.com/ShatteredSovereign/sovereign-repo-guardrails) for secret scanning and pre-commit guardrails.
- **Static YAML & source heuristics**: workflow and CLI checks intentionally avoid executing untrusted repository code or heavy YAML/AST parsers so auditing untrusted repos stays fast, dependency-free, and safe against ReDoS. Unusual YAML anchors or dynamically constructed CLI flags may require manual review.
- **Zero-network by default**: `audit` and `init` never make network calls unless `--github` is explicitly passed; `check-update` only runs when manually invoked.

## Star & Feedback

If `sovereign-repo-standard` is useful to you, please consider starring the repository on GitHub or filing a bug report / feature request via `sovereign-repo-standard feedback`.

## License

MIT. See [LICENSE](LICENSE).
