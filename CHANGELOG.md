# Changelog

All notable changes to `sovereign-repo-standard` are documented here.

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
