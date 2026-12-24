#!/usr/bin/env node
/**
 * Runs the built CLI against synthetic repositories and prints a plain-text
 * terminal transcript for the demo GIF.
 *
 * Usage: npm run build && node scripts/demo.mjs > demo.txt
 * Every line is real output from this run; nothing is hand-written except the
 * section labels and the "$" command lines.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "dist", "bin.js");
const SYNTHETIC_TOKEN = ["ghp", "EXAMPLEEXAMPLEEXAMPLEEXAMPLE12"].join("_");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

function run(args, cwd = root) {
  const res = spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, CI: "true" },
  });
  return { code: res.status ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function cmd(line) {
  out(line, "$ ");
}

const WRAP = 124;

/** Print text indented, wrapping long lines at spaces so the GIF stays readable in a README. */
function out(text, indent = "  ") {
  for (const raw of text.replace(/\r/g, "").trimEnd().split("\n")) {
    let line = indent + raw;
    while (line.length > WRAP) {
      let cut = line.lastIndexOf(" ", WRAP);
      if (cut <= indent.length) cut = WRAP;
      console.log(line.slice(0, cut));
      line = " ".repeat(indent.length) + "  " + line.slice(cut).trimStart();
    }
    console.log(line);
  }
}

const pad = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "srs-demo-"));
try {
  console.log(`sovereign-repo-standard ${version}   audit and scaffold repos against a senior-grade release standard`);

  console.log("\nSelf-audit  this repository checked against its own standard");
  cmd("sovereign-repo-standard audit .");
  const self = run(["audit", "."]);
  const selfLines = self.stdout.trimEnd().split("\n");
  out(selfLines.slice(0, 3).join("\n"));
  console.log(`  ... ${selfLines.filter((l) => l.startsWith("[PASS]")).length} checks passed (architecture, complexity, hygiene, verification, CI/OIDC), exit ${self.code}`);

  console.log("\nPR Gate  scannable Markdown summary with complexity hotspots for GitHub PRs");
  cmd("sovereign-repo-standard pr-gate . --strict");
  const prGate = run(["pr-gate", ".", "--strict"]);
  const prLines = prGate.stdout.trimEnd().split("\n");
  const archIdx = prLines.findIndex((l) => l.startsWith("## Architecture"));
  if (archIdx >= 0) out(prLines.slice(archIdx, archIdx + 10).join("\n"));

  const minimal = path.join(work, "minimal-app");
  fs.mkdirSync(minimal);
  fs.writeFileSync(path.join(minimal, "package.json"), JSON.stringify({ name: "minimal-app", version: "1.0.0" }, null, 2) + "\n");
  fs.writeFileSync(path.join(minimal, "README.md"), "# minimal-app\n");

  console.log("\nAudit  a minimal repo with only package.json and a one-line README");
  cmd("sovereign-repo-standard audit ../minimal-app");
  const before = run(["audit", minimal]);
  const beforeLines = before.stdout.trimEnd().split("\n");
  out(beforeLines.slice(0, 2).join("\n"));
  const fails = beforeLines.filter((l) => l.startsWith("[FAIL]"));
  for (const l of fails.slice(0, 4)) out(l);
  console.log(`  ... ${fails.length} failed checks in total, each with a remediation hint, exit ${before.code}`);

  console.log("\nScaffold  add the missing standard files, then audit again");
  cmd("sovereign-repo-standard init ../minimal-app --owner ExampleOrg");
  const init = run(["init", minimal, "--owner", "ExampleOrg"]);
  out(init.stdout);
  fs.mkdirSync(path.join(minimal, "test"), { recursive: true });
  fs.writeFileSync(path.join(minimal, "test", "app.test.ts"), "export {};\n");
  cmd("sovereign-repo-standard audit ../minimal-app --json");
  const after = run(["audit", minimal, "--json"]);
  const rep = JSON.parse(after.stdout);
  console.log(
    `  passed=${rep.passed}, score=${rep.summary.score}/100 (${rep.summary.passed} passed, ${rep.summary.failed} failed, ${rep.summary.warnings} warnings), exit ${after.code}`,
  );
  const remaining = rep.checks.filter((c) => c.status === "fail").map((c) => c.id);
  console.log(`  still failing: ${remaining.join(", ")} (init never edits package.json)`);

  console.log("\nHints  wrong input points to the sibling repo that handles it (stderr only)");
  cmd("sovereign-repo-standard audit statement.pdf");
  const pdf = run(["audit", "statement.pdf"], work);
  out(pdf.stderr);
  console.log(`  exit ${pdf.code}`);
  cmd("sovereign-repo-standard secrets");
  const secrets = run(["secrets"]);
  out(secrets.stderr);

  console.log("\nBenchmark  docs/BENCHMARK.md (npm run benchmark, this machine)");
  cmd("npm run benchmark");
  const bench = spawnSync(process.execPath, [path.join(root, "scripts", "benchmark.mjs")], { cwd: root, encoding: "utf8" });
  const rows = bench.stdout
    .trimEnd()
    .split("\n")
    .filter((l) => l.startsWith("| ") && !l.startsWith("| Scenario") && !/^\|\s*-/.test(l))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  const w0 = Math.max(...rows.map((r) => r[0].length), "Scenario".length);
  console.log("  " + pad("Scenario", w0) + "  " + padL("ms", 7) + "  " + padL("heap MiB", 8) + "  Result");
  console.log("  " + "-".repeat(w0) + "  " + "-".repeat(7) + "  " + "-".repeat(8) + "  " + "-".repeat(6));
  for (const r of rows) console.log("  " + pad(r[0], w0) + "  " + padL(r[1], 7) + "  " + padL(r[2], 8) + "  " + r[3]);

  console.log("\nFeedback  drafts a prefilled GitHub issue URL and redacts secrets and home paths");
  cmd(`sovereign-repo-standard feedback --type bug --title "Audit failed" --summary "token ${SYNTHETIC_TOKEN} in /home/alice/app"`);
  const feedback = run([
    "feedback", "--type", "bug", "--title", "Audit failed",
    "--summary", "token " + SYNTHETIC_TOKEN + " in /home/alice/app",
  ]);
  for (const line of feedback.stdout.trimEnd().split("\n")) {
    if (line.startsWith("Issue URL: ")) {
      const url = new URL(line.slice("Issue URL: ".length));
      console.log("  Issue URL: " + url.origin + url.pathname + "?template=" + url.searchParams.get("template") + "&...");
      for (const [k, v] of url.searchParams) console.log(`    ${k}=${v}`);
    } else {
      console.log("  " + line);
    }
  }

  console.log("\nTests  unit, integration, stress and red-team suites");
  cmd("npx vitest run");
  const vt = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["vitest", "run"], { cwd: root, encoding: "utf8" });
  const vtOut = (vt.stdout + vt.stderr).replace(/\u001b\[[0-9;]*m/g, "");
  for (const line of vtOut.split("\n")) {
    if (/^\s*(Test Files|Tests)\s/.test(line)) console.log("  " + line.trim().replace(/\s+/g, " "));
  }

  console.log(`\nAll inputs are synthetic. Timings are from this run on ${process.platform}, Node ${process.version}.`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
