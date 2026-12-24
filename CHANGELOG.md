# Changelog

All notable changes to `sovereign-repo-standard` are documented here.

## [0.1.0] - Unreleased

- Initial local implementation of `sovereign-repo-standard` CLI and library.
- Added deterministic local repository auditing (docs, `package.json`, CI/OIDC workflows, CLI UX, reproducibility) and optional `--github` ruleset/security verification.
- Added `init` / `audit --fix` scaffolding with `--dry-run` and symlink-safe containment.
- Added manual-only `check-update`, redacted `feedback` command synced to GitHub issue templates, and neutral stderr diagnostic cross-hints.
- Added unit, integration, stress, and red-team test suites plus reproducible benchmark script.
