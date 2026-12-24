# Failure-Mode Registry

Version: `1.0.0`
Last updated: `2026-12-24`

Every edge case caught in production, outside review, or red-teaming is recorded here and turned into a permanent deterministic check or regression test. No real catch is "just patched."

---

## FM-001: Fail-open defaults

- **Failure class**: Silent fail-open on incomplete scans or tool errors.
- **What slipped through**: Unreadable or oversized files were skipped while the audit still returned exit `0`, or a subprocess failure fell back silently instead of failing closed.
- **Invariant**: Any scan incompleteness (unreadable files, oversized/truncated files, scan-cap overflow, or `git` enumeration failure inside a work tree) and any unannotated silent fallback in a scanner/subprocess boundary must fail closed with a non-zero exit code.
- **Automated check / regression test**: `verification.scan-completeness`, `architecture.fail-open-fallback`, `test/scanAccounting.test.ts`, `test/failureModes.test.ts`.

---

## FM-002: Git/filesystem scope mismatch

- **Failure class**: Scope and authority mismatch between tracked git index and working tree.
- **What slipped through**: Running bare `git ls-files` without `--others --exclude-standard` missed untracked, non-ignored files created in the working tree before `git add`.
- **Invariant**: Repository-wide file enumeration using `git ls-files` must pass both `--others` and `--exclude-standard` (for example `git ls-files --cached --others --exclude-standard -z`), unless the invocation is explicitly scoped to staged files (`--staged`) or annotated with `// tracked-only:`.
- **Automated check / regression test**: `verification.git-scope-hygiene`, `test/failureModes.test.ts`, `test/scanAccounting.test.ts`.

---

## FM-003: Cross-tool contract and enum drift

- **Failure class**: Unchecked string-literal contract drift across package boundaries.
- **What slipped through**: `sovereign-repo-guardrails` emitted the skip reason `"too-large"` while `sovereign-repo-standard` checked for `"oversized"`, silently dropping oversized-file accounting across the boundary.
- **Invariant**: Cross-package status/reason strings and accounting fields must be verified with integration contract tests against real emitted payloads rather than assumed string literals.
- **Automated check / regression test**: `verification.scan-completeness`, `test/guardrails.test.ts`, `test/scanAccounting.test.ts`.

---

## FM-004: Happy-path-only testing

- **Failure class**: High line coverage without negative or fault-injection test coverage.
- **What slipped through**: Test suites passed coverage floors by exercising valid inputs while never asserting failure paths on unreadable files, oversized inputs, malformed data, or failed subprocesses.
- **Invariant**: Every repository with a test suite must pair error/failure assertions (throws, rejections, non-zero exit codes, or failed statuses) with fault-injection fixtures (malformed, corrupt, oversized, unreadable, or missing inputs).
- **Automated check / regression test**: `verification.fault-injection-tests`, `test/failureModes.test.ts`.

---

## FM-005: Silent error swallowing in file walkers and `catch` blocks

- **Failure class**: Error swallowing that converts failures into empty or truthy results.
- **What slipped through**: `catch` blocks returning `[]`, `{}`, `new Set()`, `new Map()`, `true`, or `{ ok: true }` (or returning `null` from failed subprocess/directory-walk calls) silently turned I/O or execution errors into "0 findings" or "passed."
- **Invariant**: `catch` blocks must propagate errors, record explicit failure accounting, handle specific expected error codes (such as `ENOENT`) while rethrowing others, or declare an explicit `// intentional-fallback:` / `// fail-open-ok:` rationale comment.
- **Automated check / regression test**: `architecture.fail-open-fallback`, `hygiene.swallowed-catch`, `test/failureModes.test.ts`.
