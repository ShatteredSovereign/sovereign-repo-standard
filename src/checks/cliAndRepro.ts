/**
 * CLI UX hygiene and reproducibility / benchmark checks.
 *
 * @packageDocumentation
 */

import { readRepoFileBounded, repoFileExists } from "../fsSafe.js";
import type { CheckResult } from "../types.js";
import type { CheckContext } from "./docs.js";
import type { ParsedPackageJson } from "./packageJson.js";

/** Run CLI UX and reproducibility/benchmark checks. */
export function runCliAndReproChecks(
  ctx: CheckContext,
  pkg: ParsedPackageJson | null,
): CheckResult[] {
  const results: CheckResult[] = [];
  results.push(checkCliHygiene(ctx, pkg));
  results.push(checkZeroTelemetryUpdate(ctx, pkg));
  results.push(checkReproducibility(ctx, pkg));
  results.push(checkEditorAndGitHygiene(ctx));
  return results;
}

const REQUIRED_CLI_MARKERS = ["--json", "check-update", "feedback"] as const;

function checkCliHygiene(ctx: CheckContext, pkg: ParsedPackageJson | null): CheckResult {
  if (!pkg || pkg.bin === undefined || pkg.bin === null) {
    return {
      id: "cli.ux-standard",
      category: "cli",
      status: "skip",
      severity: "info",
      message: "Package declares no bin entry (library-only package); CLI checks skipped.",
    };
  }
  const combined = readCliSourceSample(ctx);
  const missing = REQUIRED_CLI_MARKERS.filter((m) => !combined.includes(m));
  if (missing.length > 0) {
    return {
      id: "cli.ux-standard",
      category: "cli",
      status: "warn",
      severity: "warn",
      path: "src/",
      message: `CLI package may be missing standard UX capability indicator(s): ${missing.join(", ")}.`,
      remediation: "Support deterministic --json output, manual-only check-update, and a redacted feedback command.",
    };
  }
  return {
    id: "cli.ux-standard",
    category: "cli",
    status: "pass",
    severity: "info",
    path: "src/",
    message: "CLI package includes --json, manual check-update, and feedback support.",
  };
}

function readCliSourceSample(ctx: CheckContext): string {
  const roots = ctx.sourceRoots ?? ["src"];
  const srcFiles = ctx.files.filter((f) => roots.some((root) => f === root || f.startsWith(`${root}/`)) && /\.[jt]s$/.test(f)).slice(0, 40);
  let combined = "";
  for (const file of srcFiles) {
    const read = readRepoFileBounded(ctx.rootDir, file, 64 * 1024);
    if (read.content) combined += "\n" + read.content;
  }
  return combined;
}

function checkReproducibility(ctx: CheckContext, pkg: ParsedPackageJson | null): CheckResult {
  const scripts = pkg?.scripts ?? {};
  const hasBenchmarkScript =
    typeof scripts.benchmark === "string" ||
    ctx.files.some((f) => /^scripts\/benchmark\./i.test(f));
  const hasStressOrRedteamTest = ctx.files.some(
    (f) => /^(?:test|tests|__tests__|src)\/.*(?:stress|redteam|red-team|fuzz|bench).*\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(f),
  );
  const hasTestFiles = ctx.files.some(
    (f) => /^(?:test|tests|__tests__|src)\/.*\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(f),
  );

  if (!hasTestFiles) {
    return {
      id: "repro.tests-and-benchmarks",
      category: "reproducibility",
      status: "fail",
      severity: "error",
      path: "test/",
      message: "No automated test files found under test/.",
      remediation: "Add unit, integration, stress, and red-team tests under test/.",
    };
  }
  if (!hasBenchmarkScript && !hasStressOrRedteamTest) {
    return {
      id: "repro.tests-and-benchmarks",
      category: "reproducibility",
      status: "warn",
      severity: "warn",
      path: "scripts/",
      message: "Tests exist, but no reproducible benchmark script or stress/red-team test suite was detected.",
      remediation: "Add a reproducible benchmark script (scripts/benchmark.mjs) and stress/red-team tests.",
    };
  }
  return {
    id: "repro.tests-and-benchmarks",
    category: "reproducibility",
    status: "pass",
    severity: "info",
    path: "test/",
    message: "Automated tests plus reproducible benchmark/stress-test coverage are present.",
  };
}

function checkEditorAndGitHygiene(ctx: CheckContext): CheckResult {
  const hasGitignore = repoFileExists(ctx.rootDir, ".gitignore");
  const hasEditorConfig = repoFileExists(ctx.rootDir, ".editorconfig");
  const missing: string[] = [];
  if (!hasGitignore) missing.push(".gitignore");
  if (!hasEditorConfig) missing.push(".editorconfig");

  if (missing.length > 0) {
    return {
      id: "repro.repo-hygiene",
      category: "reproducibility",
      status: "warn",
      severity: "warn",
      message: `Missing repository hygiene file(s): ${missing.join(", ")}.`,
      remediation: "Add .gitignore and .editorconfig for clean diffs across operating systems.",
    };
  }
  return {
    id: "repro.repo-hygiene",
    category: "reproducibility",
    status: "pass",
    severity: "info",
    message: ".gitignore and .editorconfig are present.",
  };
}

const AGE_HINT_MARKERS = ["TOOL_RELEASE_DATE", "NO_UPDATE_NOTIFIER"] as const;
const OPT_IN_UPDATE_MARKERS = ["--apply", "--dry-run"] as const;

function missingMarkers(source: string, markers: readonly string[]): boolean {
  return markers.some((m) => !source.includes(m));
}

/**
 * Informative check for the optional zero-telemetry update UX: an offline
 * build-age hint and an explicit opt-in `update`
 * command. It never warns or fails, so repositories that only ship the
 * required manual `check-update` keep their score.
 */
function checkZeroTelemetryUpdate(ctx: CheckContext, pkg: ParsedPackageJson | null): CheckResult {
  const base = { id: "cli.zero-telemetry-update", category: "cli", severity: "info" } as const;
  if (!pkg || pkg.bin === undefined || pkg.bin === null) {
    return { ...base, status: "skip", message: "Package declares no bin entry (library-only package); update UX check skipped." };
  }
  const source = readCliSourceSample(ctx);
  const missing: string[] = [];
  if (missingMarkers(source, AGE_HINT_MARKERS)) missing.push("offline build-age hint");
  if (missingMarkers(source, OPT_IN_UPDATE_MARKERS) || !/["']update["']/.test(source)) {
    missing.push("opt-in update command");
  }
  if (missing.length > 0) {
    return {
      ...base,
      status: "skip",
      path: "src/",
      message: `Optional zero-telemetry update UX not detected: ${missing.join(", ")} (informative only; manual check-update remains the requirement).`,
      remediation:
        "Optional: add an offline build-age hint on interactive stderr (baked TOOL_RELEASE_DATE, suppressed in CI, pipes, --json, --quiet, and NO_UPDATE_NOTIFIER) and an explicit update command that never modifies project-local installs.",
    };
  }
  return {
    ...base,
    status: "pass",
    path: "src/",
    message: "CLI includes the optional zero-telemetry update UX (offline build-age hint and opt-in update command).",
  };
}
