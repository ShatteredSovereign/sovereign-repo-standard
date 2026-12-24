import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it } from "vitest";
import { auditRepo, redactText } from "../src/index.js";
import { listRepoFilesSafe, readRepoFileBounded, resolveContainedPath } from "../src/fsSafe.js";
import { stripYamlComments } from "../src/checks/workflows.js";

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "srs-redteam-"));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("red-team security & evasion tests", () => {
  it("blocks path traversal, null bytes, and external symlink escapes", () => {
    const root = makeTmpDir();
    const outside = makeTmpDir();
    const secretFile = path.join(outside, "secret.txt");
    fs.writeFileSync(secretFile, "TOP_SECRET_DATA");

    expect(resolveContainedPath(root, "../../etc/passwd")).toBeNull();
    expect(resolveContainedPath(root, "README.md\0.txt")).toBeNull();

    const escapeLink = path.join(root, "README.md");
    fs.symlinkSync(secretFile, escapeLink);
    expect(resolveContainedPath(root, "README.md")).toBeNull();

    const read = readRepoFileBounded(root, "README.md");
    expect(read.exists).toBe(false);
    expect(read.content).toBeNull();
  });

  it("survives symlink directory loops without hanging or stack overflow", () => {
    const root = makeTmpDir();
    fs.mkdirSync(path.join(root, "a", "b"), { recursive: true });
    fs.symlinkSync(root, path.join(root, "a", "b", "loop"));
    const listing = listRepoFilesSafe(root);
    expect(Array.isArray(listing.files)).toBe(true);
  });

  it("blocks comment-spoofed OIDC permissions and invisible zero-width Unicode smuggling", async () => {
    const dir = makeTmpDir();
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "release.yml"),
      [
        "name: Release",
        "# permissions:",
        "#   id-token: write",
        "on: push",
        "jobs:",
        "  pub:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: actions/checkout@\u200Bmain",
        "      - run: npm publish",
      ].join("\n"),
    );

    const report = await auditRepo(dir);
    const byId = new Map(report.checks.map((c) => [c.id, c]));
    expect(byId.get("workflows.permissions")?.status).toBe("fail");
    expect(byId.get("workflows.release-oidc")?.status).toBe("fail");
    expect(byId.get("workflows.pinned-actions")?.status).toBe("fail");
  });

  it("resists ReDoS-shaped workflow YAML lines in linear time", () => {
    const adversarial = "uses: " + "a/".repeat(40_000) + "@main # " + "#".repeat(40_000);
    const t0 = performance.now();
    const lines = stripYamlComments(adversarial);
    const elapsed = performance.now() - t0;
    expect(lines).toHaveLength(1);
    expect(elapsed).toBeLessThan(100);
  });

  it("resists JSON __proto__ prototype pollution in package.json", async () => {
    const dir = makeTmpDir();
    fs.writeFileSync(
      path.join(dir, "package.json"),
      '{"__proto__": {"polluted": true}, "name": "proto-test", "version": "1.0.0"}',
    );
    await auditRepo(dir);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("redacts GitHub tokens, npm tokens, AWS keys, Bearer headers, emails, and home paths", () => {
    const raw =
      "Path /Users/alice/dev/repo failed with ghp_123456789012345678901234, npm_abcdefghijklmnopqrstuvwxyz1234, AKIAIOSFODNN7EXAMPLE, Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9, and alice@example.com";
    const res = redactText(raw, "/Users/alice");
    expect(res.text).not.toContain("/Users/alice");
    expect(res.text).not.toContain("ghp_12345");
    expect(res.text).not.toContain("npm_abcde");
    expect(res.text).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(res.text).not.toContain("eyJhbGciOiJIUzI1Ni");
    expect(res.text).not.toContain("alice@example.com");
    expect(res.count).toBeGreaterThanOrEqual(6);
  });
});
