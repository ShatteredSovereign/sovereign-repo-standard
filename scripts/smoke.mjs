import { execFileSync } from "node:child_process";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "dist", "bin.js");

function runBin(args, envExtra = {}) {
  try {
    const stdout = execFileSync(process.execPath, [bin, ...args], {
      encoding: "utf8",
      env: { ...process.env, ...envExtra },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: String(err.stdout ?? ""),
      stderr: String(err.stderr ?? ""),
    };
  }
}

// 1. Self-audit in JSON mode must pass cleanly with zero stderr pollution.
const selfAudit = runBin(["audit", root, "--json"], { CI: "true" });
assert.equal(selfAudit.status, 0, `Self-audit failed: ${selfAudit.stdout}${selfAudit.stderr}`);
assert.equal(selfAudit.stderr, "");
const parsed = JSON.parse(selfAudit.stdout);
assert.equal(parsed.passed, true);
assert.equal(parsed.summary.failed, 0);

// 2. --help in CI=true must NOT print Star/Feedback footer.
const helpCi = runBin(["--help"], { CI: "true" });
assert.equal(helpCi.status, 0);
assert.equal(helpCi.stdout.includes("Star on GitHub"), false);

// 3. Unknown command for secret scanning must emit neutral stderr cross-hint only.
const mismatch = runBin(["scan-secrets"], { CI: "true" });
assert.equal(mismatch.status, 2);
assert.equal(mismatch.stdout, "");
assert.equal(mismatch.stderr.includes("sovereign-repo-guardrails"), true);

// 4. init --dry-run on a fresh temp dir must succeed without writing files.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "srs-smoke-"));
try {
  const initDry = runBin(["init", tmp, "--owner", "ExampleOrg", "--dry-run", "--json"], { CI: "true" });
  assert.equal(initDry.status, 0);
  const dryParsed = JSON.parse(initDry.stdout);
  assert.equal(dryParsed.dryRun, true);
  assert.equal(fs.existsSync(path.join(tmp, "SECURITY.md")), false);

  // 5. feedback --json must redact synthetic token and produce valid template URL.
  const fb = runBin(["feedback", "--type", "bug", "--title", "Smoke", "--summary", "Token " + ["ghp", "123456789012345678901234"].join("_"), "--json"]);
  assert.equal(fb.status, 0);
  const fbParsed = JSON.parse(fb.stdout);
  assert.equal(fbParsed.template, "bug_report.yml");
  assert.equal(fbParsed.url.includes("1234567890123456"), false);
  assert.equal(fbParsed.redactedCount >= 1, true);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 6. Offline check-update and unknown-flag exit 2.
const notes = runBin(["check-update", "--from", "0.6.0", "--to", "0.7.0", "--json"], { CI: "true" });
assert.equal(notes.status, 0, notes.stderr);
assert.equal(JSON.parse(notes.stdout).offline, true);
const unknownFlag = runBin(["audit", ".", "--bogus"], { CI: "true" });
assert.equal(unknownFlag.status, 2);
assert.equal(unknownFlag.stderr.includes("Unknown option for audit"), true);
const helpExtra = runBin(["--help", "extra"], { CI: "true" });
assert.equal(helpExtra.status, 2);

console.log(`smoke: PASS (self-audit score ${parsed.summary.score}/100, ${parsed.summary.passed}/${parsed.summary.total} checks passed)`);
