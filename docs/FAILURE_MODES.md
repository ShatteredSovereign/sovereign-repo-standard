# Failure-Mode Registry

Version: `1.2.0`
Last updated: `2026-12-25`

Every edge case caught in production, outside review, or red-teaming is recorded here and turned into a permanent deterministic check or regression test. No real catch is "just patched."

Version `1.1.0` adds `FM-006` through `FM-025`, drawn from public failure catalogs (MITRE CWE, OWASP Top 10 for LLM Applications 2025, OWASP Top 10 for Agentic Applications 2026, OWASP Top 10 CI/CD Security Risks, published CVEs, and public incident postmortems). Each entry is tagged with how it is enforced:

- **Deterministic check (shipped: `<check-id>`)**: an automated check in this tool already enforces the invariant.
- **Deterministic check (candidate)**: the invariant can be enforced by a static or test-level check that is not built yet.
- **Hostile-reviewer / architecture gate**: the invariant depends on runtime design or adversarial review and cannot be proven by static analysis alone.

## Index

Current coverage across the 31 entries (`FM-001`–`FM-031`): **8 shipped automated deterministic checks** (`FM-001`–`FM-005`, `FM-012`, `FM-014`, `FM-015`), **2 partially automated / static-signal checks** (`FM-010`, `FM-019`), **12 candidate checks** not yet automated (`FM-006`–`FM-009`, `FM-013`, `FM-016`, `FM-017`, `FM-023`, `FM-026`, `FM-029`, `FM-030`, `FM-031`), and **9 hostile-reviewer / architecture gates** (`FM-011`, `FM-018`, `FM-020`–`FM-022`, `FM-024`, `FM-025`, `FM-027`, `FM-028`).

| ID | Domain | Failure class | Classification |
|---|---|---|---|
| [FM-001](#fm-001-fail-open-defaults) | Fail-closed and audit integrity | Fail-open defaults | Shipped: `verification.scan-completeness`, `architecture.fail-open-fallback` |
| [FM-002](#fm-002-gitfilesystem-scope-mismatch) | Fail-closed and audit integrity | Git/filesystem scope mismatch | Shipped: `verification.git-scope-hygiene` |
| [FM-003](#fm-003-cross-tool-contract-and-enum-drift) | Fail-closed and audit integrity | Cross-tool contract and enum drift | Shipped: `verification.scan-completeness` |
| [FM-004](#fm-004-happy-path-only-testing) | Testing and verification blind spots | Happy-path-only testing | Shipped: `verification.fault-injection-tests` |
| [FM-005](#fm-005-silent-error-swallowing-in-file-walkers-and-catch-blocks) | Fail-closed and audit integrity | Silent error swallowing | Shipped: `architecture.fail-open-fallback`, `hygiene.swallowed-catch` |
| [FM-006](#fm-006-non-atomic-state-writes-and-torn-files) | Fail-closed and audit integrity | Non-atomic state writes and torn files | Candidate |
| [FM-007](#fm-007-silent-truncation-and-pagination-cutoff) | Fail-closed and audit integrity | Silent truncation and pagination cutoff | Candidate |
| [FM-008](#fm-008-path-traversal-and-symlink-escape) | Filesystem, archives, and cross-platform | Path traversal and symlink escape | Candidate |
| [FM-009](#fm-009-archive-zip-slip-and-decompression-bombs) | Filesystem, archives, and cross-platform | Archive zip-slip and decompression bombs | Candidate |
| [FM-010](#fm-010-cross-platform-path-case-reserved-name-newline-and-shell-argument-traps) | Filesystem, archives, and cross-platform | Cross-platform path, case, reserved-name, newline, and shell-argument traps | Partially shipped: `security.shell-injection` (shell command and `shell: true` sinks) |
| [FM-011](#fm-011-time-of-check-time-of-use-toctou-races) | Filesystem, archives, and cross-platform | Time-of-check time-of-use races | Hostile-reviewer / architecture gate |
| [FM-012](#fm-012-invisible-unicode-and-bidirectional-control-characters) | Security, supply chain, and CI gates | Invisible Unicode and bidirectional control characters | Shipped: `security.invisible-unicode` |
| [FM-013](#fm-013-regular-expression-denial-of-service-redos) | Security, supply chain, and CI gates | Regular expression denial of service | Candidate |
| [FM-014](#fm-014-prototype-pollution-from-untrusted-json) | Security, supply chain, and CI gates | Prototype pollution from untrusted JSON | Shipped: `security.prototype-pollution` |
| [FM-015](#fm-015-mutable-ci-action-references-and-excess-workflow-privilege) | Security, supply chain, and CI gates | Mutable CI action references and excess workflow privilege | Shipped: `workflows.pinned-actions`, `workflows.permissions` |
| [FM-016](#fm-016-spreadsheet-formula-injection-in-csv-and-xlsx-exports) | Security, supply chain, and CI gates | Spreadsheet formula injection in exports | Candidate |
| [FM-017](#fm-017-mock-divorced-tests-and-weak-assertions) | Testing and verification blind spots | Mock-divorced tests and weak assertions | Candidate |
| [FM-018](#fm-018-missing-conservation-and-idempotency-invariants) | Testing and verification blind spots | Missing conservation and idempotency invariants | Hostile-reviewer / architecture gate |
| [FM-019](#fm-019-indirect-prompt-injection-and-confused-deputy-tool-use) | Local AI, agents, retrieval, and model routing | Indirect prompt injection and confused-deputy tool use | Hostile-reviewer / architecture gate (static signals shipped: `security.prompt-injection`) |
| [FM-020](#fm-020-retrieval-and-memory-staleness-poisoning-and-unverifiable-citations) | Local AI, agents, retrieval, and model routing | Retrieval and memory staleness, poisoning, and unverifiable citations | Hostile-reviewer / architecture gate |
| [FM-021](#fm-021-silent-model-fallback-retry-storms-and-unbounded-consumption) | Local AI, agents, retrieval, and model routing | Silent model fallback, retry storms, and unbounded consumption | Hostile-reviewer / architecture gate |
| [FM-022](#fm-022-delegated-privilege-creep-and-unbounded-agent-fan-out) | Local AI, agents, retrieval, and model routing | Delegated privilege creep and unbounded agent fan-out | Hostile-reviewer / architecture gate |
| [FM-023](#fm-023-binary-floating-point-drift-in-monetary-math) | Deterministic ledgers, financial data, and backups | Binary floating-point drift in monetary math | Candidate |
| [FM-024](#fm-024-non-idempotent-ingestion-and-duplicate-posting) | Deterministic ledgers, financial data, and backups | Non-idempotent ingestion and duplicate posting | Hostile-reviewer / architecture gate |
| [FM-025](#fm-025-unverified-and-unrecoverable-backups) | Deterministic ledgers, financial data, and backups | Unverified and unrecoverable backups | Hostile-reviewer / architecture gate |
| [FM-026](#fm-026-plain-object-lookup-tables-on-untrusted-tokens) | Security, supply chain, and CI gates | Plain-object lookup tables on untrusted tokens | Candidate |
| [FM-027](#fm-027-magic-byte-polyglot-precedence) | Filesystem, archives, and cross-platform | Magic-byte polyglot precedence | Hostile-reviewer / architecture gate |
| [FM-028](#fm-028-unbounded-parser-state-stack-depth-and-forged-header-allocation) | Filesystem, archives, and cross-platform | Unbounded parser state-stack depth and forged header allocation | Hostile-reviewer / architecture gate |
| [FM-029](#fm-029-nan-and-non-finite-budget-and-threshold-bypass) | Fail-closed and audit integrity | `NaN` and non-finite budget and threshold bypass | Candidate |
| [FM-030](#fm-030-synthetic-fallback-key-and-max_safe_integer-accumulator-collisions) | Fail-closed and audit integrity | Synthetic fallback key and `MAX_SAFE_INTEGER` accumulator collisions | Candidate |
| [FM-031](#fm-031-cross-platform-symlink-enforcement-o_nofollow-absent-on-windows) | Filesystem, archives, and cross-platform | Cross-platform symlink enforcement (`O_NOFOLLOW` absent on Windows) | Candidate |

---

## FM-001: Fail-open defaults

- **Failure class**: Silent fail-open on incomplete scans or tool errors.
- **Classification**: Deterministic check (shipped: `verification.scan-completeness`, `architecture.fail-open-fallback`)
- **Reference**: [CWE-636: Not Failing Securely](https://cwe.mitre.org/data/definitions/636.html); [CWE-755: Improper Handling of Exceptional Conditions](https://cwe.mitre.org/data/definitions/755.html).
- **What slipped through**: Unreadable or oversized files were skipped while the audit still returned exit `0`, or a subprocess failure fell back silently instead of failing closed.
- **Invariant**: Any scan incompleteness (unreadable files, oversized/truncated files, scan-cap overflow, or `git` enumeration failure inside a work tree) and any unannotated silent fallback in a scanner/subprocess boundary must fail closed with a non-zero exit code.
- **Automated check / regression test**: `verification.scan-completeness`, `architecture.fail-open-fallback`, `test/scanAccounting.test.ts`, `test/failureModes.test.ts`.

---

## FM-002: Git/filesystem scope mismatch

- **Failure class**: Scope and authority mismatch between tracked git index and working tree.
- **Classification**: Deterministic check (shipped: `verification.git-scope-hygiene`)
- **Reference**: [CWE-1288: Improper Validation of Consistency within Input](https://cwe.mitre.org/data/definitions/1288.html). Internal catch; the invariant is a conservation tie-out between the enumerated file set and the working tree.
- **What slipped through**: Running bare `git ls-files` without `--others --exclude-standard` missed untracked, non-ignored files created in the working tree before `git add`.
- **Invariant**: Repository-wide file enumeration using `git ls-files` must pass both `--others` and `--exclude-standard` (for example `git ls-files --cached --others --exclude-standard -z`), unless the invocation is explicitly scoped to staged files (`--staged`) or annotated with `// tracked-only:`.
- **Automated check / regression test**: `verification.git-scope-hygiene`, `test/failureModes.test.ts`, `test/scanAccounting.test.ts`.

---

## FM-003: Cross-tool contract and enum drift

- **Failure class**: Unchecked string-literal contract drift across package boundaries.
- **Classification**: Deterministic check (shipped: `verification.scan-completeness`)
- **Reference**: [CWE-436: Interpretation Conflict](https://cwe.mitre.org/data/definitions/436.html). Internal catch across the guardrails/standard boundary.
- **What slipped through**: `sovereign-repo-guardrails` emitted the skip reason `"too-large"` while `sovereign-repo-standard` checked for `"oversized"`, silently dropping oversized-file accounting across the boundary.
- **Invariant**: Cross-package status/reason strings and accounting fields must be verified with integration contract tests against real emitted payloads rather than assumed string literals.
- **Automated check / regression test**: `verification.scan-completeness`, `test/guardrails.test.ts`, `test/scanAccounting.test.ts`.

---

## FM-004: Happy-path-only testing

- **Failure class**: High line coverage without negative or fault-injection test coverage.
- **Classification**: Deterministic check (shipped: `verification.fault-injection-tests`)
- **Reference**: [CWE-754: Improper Check for Unusual or Exceptional Conditions](https://cwe.mitre.org/data/definitions/754.html). Internal catch.
- **What slipped through**: Test suites passed coverage floors by exercising valid inputs while never asserting failure paths on unreadable files, oversized inputs, malformed data, or failed subprocesses.
- **Invariant**: Every repository with a test suite must pair error/failure assertions (throws, rejections, non-zero exit codes, or failed statuses) with fault-injection fixtures (malformed, corrupt, oversized, unreadable, or missing inputs).
- **Automated check / regression test**: `verification.fault-injection-tests`, `test/failureModes.test.ts`.

---

## FM-005: Silent error swallowing in file walkers and `catch` blocks

- **Failure class**: Error swallowing that converts failures into empty or truthy results.
- **Classification**: Deterministic check (shipped: `architecture.fail-open-fallback`, `hygiene.swallowed-catch`)
- **Reference**: [CWE-390: Detection of Error Condition Without Action](https://cwe.mitre.org/data/definitions/390.html); [CWE-252: Unchecked Return Value](https://cwe.mitre.org/data/definitions/252.html).
- **What slipped through**: `catch` blocks returning `[]`, `{}`, `new Set()`, `new Map()`, `true`, or `{ ok: true }` (or returning `null` from failed subprocess/directory-walk calls) silently turned I/O or execution errors into "0 findings" or "passed."
- **Invariant**: `catch` blocks must propagate errors, record explicit failure accounting, handle specific expected error codes (such as `ENOENT`) while rethrowing others, or declare an explicit `// intentional-fallback:` / `// fail-open-ok:` rationale comment.
- **Automated check / regression test**: `architecture.fail-open-fallback`, `hygiene.swallowed-catch`, `test/failureModes.test.ts`.

---

## FM-006: Non-atomic state writes and torn files

- **Failure class**: Partial or interleaved writes leaving truncated or half-updated state, checkpoint, ratchet, or manifest files.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-362: Concurrent Execution using Shared Resource with Improper Synchronization ('Race Condition')](https://cwe.mitre.org/data/definitions/362.html); [SQLite, Atomic Commit](https://www.sqlite.org/atomiccommit.html).
- **What slipped through**: Writing state in place (`fs.writeFileSync(target, json)`) truncates the target first. A crash, `ENOSPC`, kill signal, or concurrent writer between truncate and completion leaves a torn file that the next run parses as corrupt or, worse, as empty state. Two writers can also interleave and lose one update.
- **Invariant**: Durable state is replaced atomically: write to a temporary file in the same directory, `fsync` it, then `rename` it over the target (rename within one filesystem is atomic), and clean up the temporary file on failure. Concurrent writers use a lock or compare-and-swap on a version field. Readers reject state that fails schema or checksum validation instead of treating it as empty.
- **Automated check / regression test**: Candidate check flags direct `writeFileSync`/`writeFile`/`createWriteStream` calls whose target is a persisted state file (`.json` baselines, checkpoints, caches, ledgers) outside tests, unless routed through an atomic-write helper. Regression test: inject a crash or write error between temp write and rename and assert the previous state file is byte-identical and still parses.

---

## FM-007: Silent truncation and pagination cutoff

- **Failure class**: Stopping at the first page, buffer limit, result cap, or output limit and reporting the partial result as complete.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-252: Unchecked Return Value](https://cwe.mitre.org/data/definitions/252.html); [CWE-754: Improper Check for Unusual or Exceptional Conditions](https://cwe.mitre.org/data/definitions/754.html). Related shipped coverage: `verification.scan-completeness` already fails closed on file-size and walk-cap truncation inside repository audits.
- **What slipped through**: A paginated API or listing is read once and the loop never follows `next`, `Link`, or cursor fields; a subprocess output exceeds `maxBuffer` and the truncated output is parsed; a capped result list is reported as "0 findings" or "all items synced" because the cap was not recorded as incompleteness.
- **Invariant**: Every bounded read records whether it stopped early. Pagination continues until the source signals the end, and a missing continuation after a full page, a buffer overflow, or a hit cap is reported as incomplete and fails closed. Counts returned to callers equal counts the source reports, or the mismatch is surfaced.
- **Automated check / regression test**: Candidate check flags subprocess calls without an explicit `maxBuffer` error path and loops over paged responses that never read a continuation field. Regression test: serve two pages and assert both are consumed; force `ERR_CHILD_PROCESS_STDIO_MAXBUFFER` and assert a non-zero exit.

---

## FM-008: Path traversal and symlink escape

- **Failure class**: Untrusted path segments or links resolving outside the intended root directory.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-22: Improper Limitation of a Pathname to a Restricted Directory ('Path Traversal')](https://cwe.mitre.org/data/definitions/22.html); [CWE-59: Improper Link Resolution Before File Access ('Link Following')](https://cwe.mitre.org/data/definitions/59.html); [CWE-61: UNIX Symbolic Link (Symlink) Following](https://cwe.mitre.org/data/definitions/61.html).
- **What slipped through**: Joining a root with a user- or document-supplied name (`../../etc/passwd`, absolute paths, encoded `..%2f`) and reading or writing it; checking containment with string `startsWith` on the unresolved path, which a symlink inside the root defeats, or which `/root-other` defeats when the separator is omitted.
- **Invariant**: Resolve both the root and the candidate with `realpath`, then require the candidate to equal the root or start with `root + path.sep`. Reject absolute inputs, NUL bytes, and `..` segments before joining. Reads of untrusted trees use `lstat` and refuse or explicitly account for symlinks.
- **Automated check / regression test**: Candidate check flags `path.join(root, untrusted)` followed by `fs` access without a containment check, and `startsWith(root)` containment without a trailing separator. Regression test: `../` traversal, absolute path, and a symlink pointing outside the root must all be rejected.

---

## FM-009: Archive zip-slip and decompression bombs

- **Failure class**: Archive entries escaping the extraction directory, or small compressed inputs expanding to unbounded output.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-22: Improper Limitation of a Pathname to a Restricted Directory ('Path Traversal')](https://cwe.mitre.org/data/definitions/22.html); [CWE-409: Improper Handling of Highly Compressed Data (Data Amplification)](https://cwe.mitre.org/data/definitions/409.html); [Snyk, Zip Slip vulnerability](https://snyk.io/research/zip-slip-vulnerability). Office Open XML files (`.docx`, `.xlsx`, `.pptx`) are ZIP containers, so every document extractor is an archive reader.
- **What slipped through**: Extracting entries named `../../outside.txt` or absolute paths; following symlink entries; inflating an entry without a limit on decompressed bytes, entry count, nesting depth, or compression ratio, so a few kilobytes exhaust memory or disk.
- **Invariant**: Every entry name is normalized and checked for containment (FM-008) before any write; symlink and hardlink entries are rejected. Decompression enforces per-entry and total decompressed-byte caps, an entry-count cap, a nesting-depth cap, and a maximum compression ratio, and exceeding any cap fails closed with an explicit error rather than returning partial text.
- **Automated check / regression test**: Candidate check flags archive/inflate calls (`zlib.inflate*`, `unzip`, ZIP central-directory readers) without a declared output-size limit. Regression fixtures: an entry with `../` in its name, a symlink entry, and a small highly compressible entry that exceeds the ratio cap.

---

## FM-010: Cross-platform path, case, reserved-name, newline, and shell-argument traps

- **Failure class**: Behavior that differs between Windows and POSIX file systems, path syntax, or line endings, and untrusted data reaching a shell command string or being parsed as a command option.
- **Classification**: Deterministic check (partially shipped: `security.shell-injection` covers the shell-argument part; path, case, reserved-name, and newline traps remain candidates)
- **Reference**: [CWE-178: Improper Handling of Case Sensitivity](https://cwe.mitre.org/data/definitions/178.html); [CWE-41: Improper Resolution of Path Equivalence](https://cwe.mitre.org/data/definitions/41.html); [Microsoft Learn, Naming Files, Paths, and Namespaces](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file); [CWE-78: Improper Neutralization of Special Elements used in an OS Command ('OS Command Injection')](https://cwe.mitre.org/data/definitions/78.html); [CWE-88: Improper Neutralization of Argument Delimiters in a Command ('Argument Injection')](https://cwe.mitre.org/data/definitions/88.html).
- **What slipped through**: Splitting paths on `/` only, so `src\\a.ts` bypasses ignore or layer rules on Windows; comparing paths case-sensitively on case-insensitive file systems; writing files named `CON`, `NUL`, `NUL.txt`, or names ending in a dot or space, which Windows treats as devices or renames; matching `^...$` anchors or splitting lines without handling `\r\n`, so CRLF checkouts change results; comparing snapshot output byte-for-byte across platforms. Separately, building a command with template strings and running it through `execSync` or `spawn(..., { shell: true })` lets file names containing `;`, `&`, `|`, backticks, or `$()` execute, and passing an untrusted file name such as `--output=/tmp/x` or `-rf` as a positional argument without a `--` separator lets it be parsed as an option.
- **Invariant**: Paths are normalized with `path` APIs and compared in a single canonical form (forward slashes, and case-folded where the target file system is case-insensitive). Output file names derived from untrusted input are checked against reserved device names and trailing dots/spaces. Text parsing normalizes `\r\n` to `\n` before matching, and snapshots are compared after newline normalization. CI runs the suite on Windows, macOS, and Linux. Subprocesses are invoked with an argument array and `shell: false` (the default for `execFile`/`spawn`); untrusted positional arguments follow a `--` end-of-options separator where the tool supports it, or are validated against an allowlist.
- **Automated check / regression test**: Candidate check flags `split("/")` or `"/src/"`-style literals applied to file-system paths, and `.gitattributes` missing `* text=auto eol=lf` or equivalent. Shipped in 0.6.4: `security.shell-injection` flags `exec`/`execSync` calls bound to `child_process` whose command is not a static string literal or no-substitution template literal, and `spawn`/`spawnSync`/`execFile`/`execFileSync`/`fork` calls whose options set `shell` to anything other than `false`. Reviewed exceptions require `// shell-injection-ok: <reason>`. Unreadable or truncated source files fail the check. Regression test: CRLF fixtures and backslash paths produce identical results to LF and forward-slash inputs; a fixture file name containing shell metacharacters and one starting with `-` is processed as a literal file name; CI matrix includes `windows-latest`.

---

## FM-011: Time-of-check time-of-use (TOCTOU) races

- **Failure class**: Acting on a resource based on an earlier check whose result may no longer hold.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [CWE-367: Time-of-check Time-of-use (TOCTOU) Race Condition](https://cwe.mitre.org/data/definitions/367.html); [CWE-362: Concurrent Execution using Shared Resource with Improper Synchronization ('Race Condition')](https://cwe.mitre.org/data/definitions/362.html).
- **What slipped through**: `if (fs.existsSync(p)) fs.readFileSync(p)` or `stat` then `open`: the file can be deleted, replaced, or swapped for a symlink between the check and the use, producing an unhandled `ENOENT` or reading a different file than the one checked.
- **Invariant**: Operate on the resource directly and handle the resulting error (`open` then `fstat` on the file descriptor), rather than checking first. Where a check is unavoidable, the failure of the subsequent operation is handled explicitly and never converted into success.
- **Automated check / regression test**: Hostile-reviewer check for `existsSync`/`statSync` guarding a later open, read, write, or unlink of the same path. Regression test: delete or replace the file between check and use (fault injection) and assert a defined error result.

---

## FM-012: Invisible Unicode and bidirectional control characters

- **Failure class**: Hidden or reordering characters that make reviewed text differ from processed text.
- **Classification**: Deterministic check (shipped: `security.invisible-unicode`)
- **Reference**: [CVE-2021-42574](https://nvd.nist.gov/vuln/detail/CVE-2021-42574) (Trojan Source, bidirectional override characters); [CWE-176: Improper Handling of Unicode Encoding](https://cwe.mitre.org/data/definitions/176.html); [CWE-1427: Improper Neutralization of Input Used for LLM Prompting](https://cwe.mitre.org/data/definitions/1427.html).
- **What slipped through**: Bidirectional overrides (U+202A to U+202E, U+2066 to U+2069), zero-width characters (U+200B to U+200D, U+FEFF), and Unicode tag characters can hide instructions inside documents or source, reorder displayed code, or smuggle text past human review and keyword filters before a model or parser consumes it.
- **Invariant**: Untrusted documents and repository text are scanned deterministically for bidirectional controls, zero-width characters, and tag characters before any model, reviewer, or downstream parser sees them; hits are reported or stripped with explicit accounting, never silently passed through.
- **Automated check / regression test**: `security.invisible-unicode`. Regression fixtures include each bidirectional override, zero-width joiner, and tag-character range.

---

## FM-013: Regular expression denial of service (ReDoS)

- **Failure class**: Regular expressions with catastrophic backtracking on crafted untrusted input.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-1333: Inefficient Regular Expression Complexity](https://cwe.mitre.org/data/definitions/1333.html); [Cloudflare, Details of the Cloudflare outage on July 2, 2019](https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/).
- **What slipped through**: Patterns with nested quantifiers or overlapping alternatives (`(a+)+`, `(.*a){n}`, `\\s*\\s*`) run on attacker-controlled documents, so input a few dozen characters long takes seconds to minutes. Cloudflare's July 2, 2019 outage was caused by a WAF rule containing a regular expression that backtracked enormously and exhausted CPU.
- **Invariant**: Regular expressions applied to untrusted input run in linear time: no nested quantifiers over overlapping character sets, bounded repetitions, and an input-length cap before matching. Parsers with strict time budgets prefer tokenizers or explicit scans.
- **Automated check / regression test**: Candidate check runs a static ReDoS analyzer over regex literals in `src/`. Regression test: feed adversarial strings (long runs of the repeated class followed by a failing character) and assert matching completes within a fixed time budget.

---

## FM-014: Prototype pollution from untrusted JSON

- **Failure class**: Untrusted keys modifying `Object.prototype` or being looked up as inherited properties.
- **Classification**: Deterministic check (shipped: `security.prototype-pollution`)
- **Reference**: [CWE-1321: Improperly Controlled Modification of Object Prototype Attributes ('Prototype Pollution')](https://cwe.mitre.org/data/definitions/1321.html); [CWE-915: Improperly Controlled Modification of Dynamically-Determined Object Attributes](https://cwe.mitre.org/data/definitions/915.html).
- **What slipped through**: Recursive merge, deep-set, or config-override code assigning `target[key] = value` where `key` comes from parsed JSON containing `"__proto__"`, `"constructor"`, or `"prototype"`; using a plain object as a lookup map so `map[userKey]` returns inherited functions such as `toString`.
- **Invariant**: Keys from untrusted input are rejected or skipped when they are `__proto__`, `constructor`, or `prototype`. Lookup tables use `Map` or `Object.create(null)`, and membership uses `Object.hasOwn`. Parsed configuration is validated against a schema before merging.
- **Automated check / regression test**: Shipped in 0.6.4: `security.prototype-pollution` flags direct `Object.prototype`/`__proto__` mutation and unguarded dynamic property writes whose key comes from object-iteration loops or callbacks or from a recursive merge/deep-set helper. A write is treated as guarded when the enclosing function, before the write, mentions `__proto__`, `constructor`, or `prototype`, builds the target with `Object.create(null)`, or checks membership against a literal `Set`, `Map`, or array allowlist. A dangerous-key string inside a nested function does not count as a guard. Reviewed exceptions require `// prototype-pollution-ok: <reason>`. The check also flags unguarded `Object.assign` of a dynamic source inside object iteration or a recursive merge. It is a heuristic: it does not detect inherited-property lookups such as `map[userKey]`, and a preceding guard in the same function is assumed to protect the write. Regression test: parse `{"__proto__": {"polluted": true}}` through every merge and config path and assert `({}).polluted === undefined`.

---

## FM-015: Mutable CI action references and excess workflow privilege

- **Failure class**: CI executing third-party code selected by a movable tag, or running with broader token permissions than the job needs.
- **Classification**: Deterministic check (shipped: `workflows.pinned-actions`, `workflows.permissions`). Since 0.6.4, `workflows.pinned-actions` requires a full 40-character commit SHA for third-party actions and a `@sha256:` digest for `docker://` images; `workflows.permissions` requires a top-level permissions block and rejects top-level `write-all` or `<scope>: write`.
- **Reference**: [CVE-2025-30066](https://nvd.nist.gov/vuln/detail/CVE-2025-30066) (tj-actions/changed-files: tags v1 through v45.0.7 were repointed to a malicious commit); [OWASP Top 10 CI/CD Security Risks, CICD-SEC-3 Dependency Chain Abuse](https://owasp.org/www-project-top-10-ci-cd-security-risks/); [CICD-SEC-4 Poisoned Pipeline Execution](https://owasp.org/www-project-top-10-ci-cd-security-risks/); [CICD-SEC-5 Insufficient PBAC](https://owasp.org/www-project-top-10-ci-cd-security-risks/); [CWE-829: Inclusion of Functionality from Untrusted Control Sphere](https://cwe.mitre.org/data/definitions/829.html).
- **What slipped through**: `uses: owner/action@v4` trusts whatever commit the tag points to today. In March 2025 the tj-actions/changed-files tags were modified to point at a commit that printed secrets into workflow logs.
- **Invariant**: Third-party actions are pinned to a full 40-character commit SHA with a version comment. Every workflow declares top-level `permissions: contents: read` (or `permissions: {}`) and grants extra scopes only at the job that needs them. `pull_request_target` workflows never check out and execute untrusted pull request code.
- **Automated check / regression test**: `workflows.pinned-actions` requires a 40-character SHA for non-local actions, and `workflows.permissions` flags write scopes declared at the top level. Regression fixtures in `test/fmChecks.test.ts`: `@v4`, `@v4.2.0`, abbreviated SHAs, and unpinned `docker://` images fail; `@<40-hex>` and local `./` actions pass; top-level `contents: write` and `write-all` fail; job-level `id-token: write` passes.

---

## FM-016: Spreadsheet formula injection in CSV and XLSX exports

- **Failure class**: Exported cell text from untrusted documents being interpreted as a spreadsheet formula.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-1236: Improper Neutralization of Formula Elements in a CSV File](https://cwe.mitre.org/data/definitions/1236.html).
- **What slipped through**: A description or memo extracted from a statement or invoice begins with `=`, `+`, `-`, `@`, tab, or carriage return. Written verbatim into CSV or XLSX, spreadsheet software evaluates it as a formula when the file is opened, which can trigger external links or commands.
- **Invariant**: Text cells exported to CSV or XLSX that begin with a formula trigger character are neutralized (for example prefixed with an apostrophe or written explicitly as a string cell type), while numeric cells, including negative amounts, keep their numeric type.
- **Automated check / regression test**: Candidate check flags CSV/XLSX writers that serialize untrusted strings without a formula-neutralization step. Regression test: export rows whose text starts with `=HYPERLINK(...)`, `+1`, `@SUM`, and a negative numeric amount; assert text is neutralized and the negative number stays numeric.

---

## FM-017: Mock-divorced tests and weak assertions

- **Failure class**: Tests that execute code without verifying behavior, or mocks that diverge from the real dependency.
- **Classification**: Deterministic check (candidate). Related shipped coverage: `testing.honesty` flags assertion-free tests, `.skip`/`.only`, and wall-clock sleeps.
- **Reference**: Mutation testing measures whether a suite detects small injected faults, which line coverage alone cannot show ([PIT mutation testing](https://pitest.org/)). Related weakness: [CWE-754: Improper Check for Unusual or Exceptional Conditions](https://cwe.mitre.org/data/definitions/754.html).
- **What slipped through**: High line coverage achieved by tests that call functions and assert only that they do not throw, snapshot tests accepted without review, or mocks that return shapes, error codes, or ordering the real file system, subprocess, or library never produces, so the suite stays green while real behavior breaks.
- **Invariant**: Every test asserts concrete expected outputs, including error codes and exit statuses. Mocks of external boundaries are checked against the real dependency with at least one contract or integration test. Mutation testing, or deliberate fault injection, periodically confirms that tests fail when behavior changes.
- **Automated check / regression test**: Candidate check flags tests whose only assertions are `toBeDefined`, `not.toThrow`, or `toBeTruthy`, and mocks of `node:fs`/`child_process` without a corresponding real-dependency test. Regression test: mutate a return value or comparison in `src/` and confirm the suite fails.

---

## FM-018: Missing conservation and idempotency invariants

- **Failure class**: Pipelines that transform, split, merge, or re-run data without proving totals tie out or that repeated runs are stable.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [CWE-1288: Improper Validation of Consistency within Input](https://cwe.mitre.org/data/definitions/1288.html). The accounting analog is the roll-forward tie-out: opening balance plus changes equals closing balance.
- **What slipped through**: A converter drops rows, pages, or records and still reports success; running the same command twice produces different output (timestamps, map iteration order, unstable sorting); a split-and-recombine step loses or duplicates items at boundaries.
- **Invariant**: Every transformation asserts conservation: inputs accounted for equal outputs plus explicitly reported rejects (`in = out + rejected`), and control totals (row counts, sums) match the source. Running a deterministic command twice on the same input yields byte-identical output. Property tests assert round-trip and idempotency (`f(f(x)) = f(x)` where applicable).
- **Automated check / regression test**: Hostile-reviewer requirement that each parser, converter, or exporter has a conservation test and a double-run determinism test. Candidate check: require tests whose names or assertions reference totals, tie-out, idempotency, or determinism for repositories that transform data.

---

## FM-019: Indirect prompt injection and confused-deputy tool use

- **Failure class**: Instructions embedded in untrusted content steering a model that holds tools or privileges.
- **Classification**: Hostile-reviewer / architecture gate. Static signals shipped: `security.prompt-injection` detects injection phrasing in repository text.
- **Reference**: [OWASP Top 10 for LLM Applications 2025, LLM01:2025 Prompt Injection](https://genai.owasp.org/llm-top-10/) and [LLM06:2025 Excessive Agency](https://genai.owasp.org/llm-top-10/); [OWASP Top 10 for Agentic Applications 2026, ASI01 Agent Goal Hijack and ASI02 Tool Misuse and Exploitation](https://genai.owasp.org/top-10-for-agentic-applications-2026/); [CWE-1427: Improper Neutralization of Input Used for LLM Prompting](https://cwe.mitre.org/data/definitions/1427.html); [CWE-441: Unintended Proxy or Intermediary ('Confused Deputy')](https://cwe.mitre.org/data/definitions/441.html).
- **What slipped through**: A PDF, spreadsheet, email, web page, or retrieved chunk contains embedded instructions that try to override the operator's task and trigger tool actions, including hidden text (FM-012). The model treats it as an instruction and uses shell, file-system, or network tools with the operator's privileges.
- **Invariant**: Untrusted content passes through a deterministic, non-model sanitizer for invisible Unicode and injection patterns before any model sees it, and is clearly delimited as data. Components that process untrusted documents run with least privilege: read-only intake, write-only staging, no shell or arbitrary file-system tools, and network restricted to loopback or one configured model endpoint. Tool calls with side effects require policy checks outside the model.
- **Automated check / regression test**: `security.prompt-injection` for repository text. Architecture gate: red-team fixtures with visible, hidden, and encoded injections in documents; assert the sanitizer flags them and that the processing component cannot reach shell, arbitrary paths, or unapproved network endpoints.

---

## FM-020: Retrieval and memory staleness, poisoning, and unverifiable citations

- **Failure class**: Retrieval indexes or agent memory returning outdated, deleted, poisoned, or unattributable content.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [OWASP Top 10 for LLM Applications 2025, LLM04:2025 Data and Model Poisoning, LLM08:2025 Vector and Embedding Weaknesses, and LLM09:2025 Misinformation](https://genai.owasp.org/llm-top-10/); [OWASP Top 10 for Agentic Applications 2026, ASI06 Memory & Context Poisoning](https://genai.owasp.org/top-10-for-agentic-applications-2026/).
- **What slipped through**: A source document is edited or deleted but its old chunks and embeddings remain searchable; an untrusted document inserted into the index injects instructions or false facts that are later retrieved as authoritative; answers cite sources that do not contain the claimed text, or cite nothing.
- **Invariant**: Every indexed chunk stores its source identifier, source content hash, and version. Retrieval verifies the source still exists and its hash matches before returning a chunk; edits and deletes invalidate or rebuild affected chunks. Ingested content is sanitized (FM-019) and tagged with provenance and trust level. Every citation resolves to an existing source span whose text supports the claim, and unsupported claims are marked unverified.
- **Automated check / regression test**: Regression tests: index a document, edit it, and assert old chunks are not returned; delete it and assert none are returned; insert a poisoned document and assert it is flagged or quarantined; assert every citation maps to a real span.

---

## FM-021: Silent model fallback, retry storms, and unbounded consumption

- **Failure class**: Routing layers that change model, retry, or spend without explicit limits or disclosure.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [OWASP Top 10 for LLM Applications 2025, LLM10:2025 Unbounded Consumption](https://genai.owasp.org/llm-top-10/); [CWE-770: Allocation of Resources Without Limits or Throttling](https://cwe.mitre.org/data/definitions/770.html); [CWE-799: Improper Control of Interaction Frequency](https://cwe.mitre.org/data/definitions/799.html); [CWE-835: Loop with Unreachable Exit Condition ('Infinite Loop')](https://cwe.mitre.org/data/definitions/835.html).
- **What slipped through**: A primary model fails and the router silently falls back to a weaker or different model, so results change without the caller knowing; `429` or `5xx` responses trigger immediate retries with no backoff, jitter, or attempt cap, amplifying load; agent loops keep calling models with no token, cost, time, or step budget.
- **Invariant**: Every response records which model actually served it and whether a fallback occurred; fallback policy is explicit and callers can require the primary. Retries are bounded by a maximum attempt count, exponential backoff with jitter, `Retry-After` when present, and a circuit breaker. Each request and session has token, cost, wall-clock, and step budgets, and exceeding a budget fails closed with a clear error.
- **Automated check / regression test**: Fault-injection tests: primary returns `503` and assert fallback is recorded in output metadata; return `429` repeatedly and assert retries stop at the cap with backoff; exhaust a budget and assert termination with a non-success status.

---

## FM-022: Delegated privilege creep and unbounded agent fan-out

- **Failure class**: Delegated workers inheriting more authority than their task needs, or spawning unbounded recursive work.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [OWASP Top 10 for Agentic Applications 2026, ASI03 Identity and Privilege Abuse, ASI08 Cascading Failures, and ASI10 Rogue Agents](https://genai.owasp.org/top-10-for-agentic-applications-2026/); [CWE-250: Execution with Unnecessary Privileges](https://cwe.mitre.org/data/definitions/250.html); [CWE-269: Improper Privilege Management](https://cwe.mitre.org/data/definitions/269.html); [CWE-674: Uncontrolled Recursion](https://cwe.mitre.org/data/definitions/674.html).
- **What slipped through**: A subagent receives the parent's full tool set, credentials, and write access even when its task is read-only; agents delegate to new agents that delegate again, with no depth, concurrency, or budget cap; a failure in one worker cascades into retries across the whole tree.
- **Invariant**: Delegated capabilities narrow monotonically: a child receives a subset of the parent's tools, paths, network endpoints, and credentials, and can never widen them. Delegation has explicit maximum depth, concurrent-worker, and budget caps enforced by the orchestrator, not by the model. Results from workers are validated before being merged, and irreversible actions require approval at the authority boundary.
- **Automated check / regression test**: Regression tests: attempt to grant a child a capability the parent lacks and assert denial; exceed depth or concurrency caps and assert refusal; inject a worker failure and assert it is contained and reported rather than retried without bound.

---

## FM-023: Binary floating-point drift in monetary math

- **Failure class**: Currency and quantity calculations using IEEE-754 binary floating-point numbers.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-1339: Insufficient Precision or Accuracy of a Real Number](https://cwe.mitre.org/data/definitions/1339.html); [CWE-682: Incorrect Calculation](https://cwe.mitre.org/data/definitions/682.html).
- **What slipped through**: `0.1 + 0.2 !== 0.3` in JavaScript. Summing amounts parsed with `parseFloat`, multiplying by tax rates, or rounding with `toFixed` accumulates sub-cent errors, so ledger totals, splits, and reconciliations are off by a cent and tie-outs fail or, worse, are forced to balance.
- **Invariant**: Monetary values are stored and computed as integers in minor units (cents) or with a decimal fixed-point type; amounts are parsed from strings without passing through binary floats. Division and allocation use an explicit rounding rule, and allocated parts sum exactly to the original amount. Totals are verified with conservation tie-outs (FM-018).
- **Automated check / regression test**: Candidate check flags `parseFloat`, `Number(...)` on amount fields, and `toFixed` in modules that handle money, unless annotated. Regression tests: `0.1 + 0.2` style sums, repeating-decimal tax rates, and allocations such as splitting 100 cents three ways sum exactly.

---

## FM-024: Non-idempotent ingestion and duplicate posting

- **Failure class**: Re-importing the same source data creating duplicate records.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [CWE-841: Improper Enforcement of Behavioral Workflow](https://cwe.mitre.org/data/definitions/841.html). Idempotency means applying an operation more than once has the same effect as applying it once.
- **What slipped through**: A bank statement, PDF, or CSV is imported twice (retry after a crash, overlapping statement periods, or a renamed file), and each row is appended as a new transaction, doubling balances. Deduplication keyed only on file name or import time misses renamed or overlapping files.
- **Invariant**: Every imported record carries a deterministic idempotency key derived from stable source content (source account, date, amount, normalized description, and an occurrence index for legitimate same-day duplicates), enforced by a uniqueness constraint. Re-importing identical or overlapping sources produces zero new postings and reports the skipped duplicates. Imports are atomic (FM-006), so a crash mid-import leaves no partial batch.
- **Automated check / regression test**: Regression tests: import the same file twice and assert identical ledger state; import overlapping statement periods and assert no duplicates; crash mid-import and re-run, asserting no partial or duplicate postings; include two genuinely identical same-day transactions and assert both are kept.

---

## FM-025: Unverified and unrecoverable backups

- **Failure class**: Backups that are assumed valid but were never verified or restore-tested.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [GitLab, Postmortem of database outage of January 31, 2017](https://about.gitlab.com/blog/gitlab-dot-com-database-incident/): regular backups were "producing files only a few bytes in size", the S3 backup bucket was empty, and "out of five backup/replication techniques deployed none are working reliably or set up in the first place." [CWE-354: Improper Validation of Integrity Check Value](https://cwe.mitre.org/data/definitions/354.html); [CWE-353: Missing Support for Integrity Check](https://cwe.mitre.org/data/definitions/353.html).
- **What slipped through**: A backup job exits `0` while writing empty or partial files; checksums are never recorded or compared; no restore has ever been performed; recovery depends on the same tool, service, or machine that failed.
- **Invariant**: Each backup records a manifest with per-file checksums and sizes, and the job verifies the written copy against the source before reporting success. Restores are drilled on a schedule into a clean location and verified against the manifest. Recovery instructions and checksums are stored with the backup so it can be restored with standard tools, without the application that created it.
- **Automated check / regression test**: Fault-injection tests: simulate a truncated or zero-byte backup file and assert verification fails; corrupt one byte and assert checksum mismatch; run a full restore drill in CI or on schedule and compare restored content hashes to the manifest.

---

## FM-026: Plain-object lookup tables on untrusted tokens

- **Failure class**: Prototype-chain read collisions on plain JS objects indexed by untrusted keys (extends `FM-014` from writes to reads).
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-1321: Improperly Controlled Modification of Object Prototype Attributes](https://cwe.mitre.org/data/definitions/1321.html). Found across multiple extraction, intake, and routing repositories when untrusted XML entities (`&constructor;`), RTF control words, CLI subcommands, file extensions (`report.constructor`), or route keys were looked up on plain `Record<string, T>` objects or via `key in obj`.
- **What slipped through**: Looking up `constructor`, `toString`, `valueOf`, or `hasOwnProperty` on a plain object returned `Object.prototype` functions instead of `undefined`, causing unhandled `TypeError` crashes, leaked function strings, or unintended command/route dispatch.
- **Invariant**: Every lookup table indexed by untrusted or external tokens (XML entities, parser keywords, file extensions, CLI subcommands, route names, account/form/adapter codes) must use `Map` / `ReadonlyMap`, `Object.create(null)`, or an explicit `Object.hasOwn(table, key)` guard.
- **Automated check / regression test**: Adversarial tests passing `constructor`, `toString`, `valueOf`, `__proto__`, and `hasOwnProperty` as entity names, extensions, CLI commands, and map keys, asserting clean rejection or `undefined` without throwing `TypeError` or leaking `function Object()`.

---

## FM-027: Magic-byte polyglot precedence

- **Failure class**: Header-window magic scanning misclassifying polyglot files before checking exact offset-0 rival signatures.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [CWE-434: Unrestricted Upload of File with Dangerous Type](https://cwe.mitre.org/data/definitions/434.html); [CWE-436: Interpretation Conflict](https://cwe.mitre.org/data/definitions/436.html). Caught during `sovereign-pdf-extract` hardening when a PNG/JPEG/TIFF carrying `%PDF-1.7` inside its first 1024 bytes of metadata was misclassified as a PDF.
- **What slipped through**: Scanning a 1024-byte header window for `%PDF-` before testing exact offset-0 magic signatures of rival formats allowed embedded metadata in images or archives to hijack file classification.
- **Invariant**: File-type preflight must check exact offset-0 magic signatures of all known rival formats before running any windowed or heuristic magic scan.
- **Automated check / regression test**: Polyglot red-team fixtures (e.g., valid PNG/JPEG/TIFF header at offset 0 with `%PDF-1.7` in metadata within the first 1024 bytes) asserting the offset-0 format wins or the polyglot is rejected.

---

## FM-028: Unbounded parser state-stack depth and forged header allocation

- **Failure class**: Memory or CPU denial of service via unbalanced state-push operators or forged container directory/stream sizes.
- **Classification**: Hostile-reviewer / architecture gate
- **Reference**: [CWE-770: Allocation of Resources Without Limits or Throttling](https://cwe.mitre.org/data/definitions/770.html); [CWE-674: Uncontrolled Recursion](https://cwe.mitre.org/data/definitions/674.html). Caught during PDF graphics-state (`q` / `OPS.save`) and OLE2/ZIP container hardening.
- **What slipped through**: Repeated unbalanced `OPS.save` (`q`) operators in a PDF content stream grew the graphics-state stack without bound, and forged large stream/directory lengths on tiny OLE2/ZIP containers could allocate excessive memory before output caps applied.
- **Invariant**: Every parser state stack must enforce an explicit depth cap (for example, 1024), and every container stream or directory allocation must be bounded by actual walked container bytes and explicit entry-count ceilings.
- **Automated check / regression test**: Adversarial fixtures with thousands of unbalanced push/save operators, truncated central-directory headers, and forged oversized stream lengths on small buffers, asserting bounded memory and deterministic error or cap behavior.

---

## FM-029: `NaN` and non-finite budget and threshold bypass

- **Failure class**: Numeric caps, budgets, thresholds, and circuit breakers silently bypassed by `NaN`, `Infinity`, or negative values.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-682: Incorrect Calculation](https://cwe.mitre.org/data/definitions/682.html); [CWE-20: Improper Input Validation](https://cwe.mitre.org/data/definitions/20.html). Caught across model routing, guardrails, and standard config/file-read boundaries.
- **What slipped through**: In JavaScript/TypeScript, `NaN > limit`, `size > NaN`, and `count >= NaN` all evaluate to `false`, and `Math.max(1, NaN)` evaluates to `NaN`. Passing `NaN` or `Infinity` as a cost budget, token cap, byte cap, or quality threshold silently disabled enforcement or caused silent zero-byte truncation.
- **Invariant**: Every numeric cap, budget, byte limit, monetary amount, and threshold must be validated with `Number.isFinite(v)` and explicit range bounds (`v >= 0` or `v >= 1`) at the boundary, failing closed on invalid values.
- **Automated check / regression test**: Fault-injection tests passing `Number.NaN`, `Number.POSITIVE_INFINITY`, `Number.NEGATIVE_INFINITY`, and negative numbers into every budget, byte-cap, and threshold option, asserting fail-closed rejection or safe default enforcement.

---

## FM-030: Synthetic fallback key and `MAX_SAFE_INTEGER` accumulator collisions

- **Failure class**: Synthetic auto-generated map/accumulator keys colliding with untrusted literal IDs or losing precision above `Number.MAX_SAFE_INTEGER`.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-682: Incorrect Calculation](https://cwe.mitre.org/data/definitions/682.html); [CWE-840: Business Logic Errors](https://cwe.mitre.org/data/definitions/840.html). Caught during streaming LLM tool-call accumulator hardening.
- **What slipped through**: Generating fallback keys like `fn_${size}` or `output_index:${idx}` without checking `map.has(key)` allowed a literal untrusted ID to collide with and overwrite a synthetic entry; incrementing an auto-key counter past `Number.MAX_SAFE_INTEGER` (`9007199254740992 + 1 === 9007199254740992`) silently overwrote prior entries.
- **Invariant**: Before inserting a synthetic fallback key into an accumulator, verify `!map.has(key)` (advancing until unused) and keep numeric auto-key counters strictly within safe integers (`Number.isSafeInteger`).
- **Automated check / regression test**: Adversarial tests feeding a literal ID equal to the next synthetic key (e.g. `fn_0`) alongside an anonymous item, and testing accumulator behavior near `Number.MAX_SAFE_INTEGER`, asserting zero silent overwrites.

---

## FM-031: Cross-platform symlink enforcement (`O_NOFOLLOW` absent on Windows)

- **Failure class**: Relying solely on `fs.constants.O_NOFOLLOW` for symlink rejection, leaving Windows vulnerable because `O_NOFOLLOW` is `undefined` on Win32.
- **Classification**: Deterministic check (candidate)
- **Reference**: [CWE-59: Improper Link Resolution Before File Access](https://cwe.mitre.org/data/definitions/59.html); [CWE-367: Time-of-check Time-of-use Race Condition](https://cwe.mitre.org/data/definitions/367.html). Caught across CLI file readers during cross-platform hardening.
- **What slipped through**: Code that passed `fs.constants.O_NOFOLLOW` alone to `openSync` silently evaluated to `0` (or `NaN`/`undefined`) on Windows, following symlinks without error, while code that used `lstatSync` alone left a TOCTOU window on POSIX.
- **Invariant**: Pair explicit `lstatSync(path).isSymbolicLink()` rejection with `openSync(path, O_RDONLY | (O_NOFOLLOW ?? 0))` and `fstatSync(fd).isFile()` verification so both Windows and POSIX reject symlinks while POSIX closes the check-then-open TOCTOU window.
- **Automated check / regression test**: Cross-platform symlink tests (and mocked `lstatSync`/`O_NOFOLLOW` checks) asserting symlinks and non-regular files are rejected on both POSIX and Windows.
