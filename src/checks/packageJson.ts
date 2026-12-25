/**
 * package.json hygiene checks: metadata, exports, files allowlist, engines,
 * verification scripts, and postinstall-spam prevention.
 *
 * @packageDocumentation
 */

import { readRepoFileBounded } from "../fsSafe.js";
import type { CheckResult } from "../types.js";
import type { CheckContext } from "./docs.js";
import { runPackageExportsCheck } from "./packageExports.js";

/** Parsed package.json subset inspected by audit modules. */
export interface ParsedPackageJson {
  readonly name?: string;
  readonly version?: string;
  readonly description?: string;
  readonly license?: string;
  readonly type?: string;
  readonly main?: string;
  readonly types?: string;
  readonly typings?: string;
  readonly exports?: unknown;
  readonly bin?: unknown;
  readonly files?: unknown;
  readonly engines?: Record<string, unknown>;
  readonly scripts?: Record<string, unknown>;
  readonly dependencies?: Record<string, unknown>;
  readonly repository?: unknown;
}

/** Result of reading and safely parsing package.json. */
export interface PackageAuditOutput {
  readonly pkg: ParsedPackageJson | null;
  readonly checks: readonly CheckResult[];
}

/** Parse package.json safely and run all package hygiene checks. */
export function runPackageJsonChecks(ctx: CheckContext): PackageAuditOutput {
  const loaded = loadParsedPackageJson(ctx);
  if (loaded.error !== undefined) {
    return { pkg: null, checks: [loaded.error] };
  }
  const pkg = loaded.pkg;
  return {
    pkg,
    checks: [
      checkMetadata(pkg),
      checkEngines(pkg),
      checkFilesAllowlist(pkg),
      checkExports(pkg),
      runPackageExportsCheck(ctx.rootDir, pkg),
      checkNoInstallSpam(pkg),
      checkScripts(pkg),
      checkRuntimeDeps(pkg),
    ],
  };
}

function loadParsedPackageJson(
  ctx: CheckContext,
): { readonly pkg: ParsedPackageJson; readonly error?: undefined } | { readonly pkg?: undefined; readonly error: CheckResult } {
  const read = readRepoFileBounded(ctx.rootDir, "package.json", ctx.maxFileBytes);
  if (!read.exists || read.content === null) {
    return { error: pkgFail("package.exists", "Missing package.json at repository root.", "Initialize a valid package.json with engines, files, exports, and repository metadata.") };
  }
  try {
    const parsed: unknown = JSON.parse(read.content);
    if (!isPlainObject(parsed)) {
      return { error: pkgFail("package.valid-json", "package.json must be a JSON object.", "Replace package.json with a valid JSON object.") };
    }
    return { pkg: toParsedPackage(parsed) };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Invalid JSON";
    return { error: pkgFail("package.valid-json", `Malformed package.json: ${msg}`, "Fix JSON syntax errors in package.json.") };
  }
}

function pkgFail(id: string, message: string, remediation: string): CheckResult {
  return { id, category: "package", status: "fail", severity: "error", path: "package.json", message, remediation };
}

function toParsedPackage(raw: Record<string, unknown>): ParsedPackageJson {
  return {
    ...pickStr(raw, "name"),
    ...pickStr(raw, "version"),
    ...pickStr(raw, "description"),
    ...pickStr(raw, "license"),
    ...pickStr(raw, "type"),
    ...pickStr(raw, "main"),
    ...pickStr(raw, "types"),
    ...pickStr(raw, "typings"),
    ...pickObj(raw, "engines"),
    ...pickObj(raw, "scripts"),
    ...pickObj(raw, "dependencies"),
    ...(Array.isArray(raw["files"]) ? { files: raw["files"] } : {}),
    ...(raw["exports"] !== undefined ? { exports: raw["exports"] } : {}),
    ...(raw["bin"] !== undefined ? { bin: raw["bin"] } : {}),
    ...(raw["repository"] !== undefined ? { repository: raw["repository"] } : {}),
  };
}

function pickStr<K extends string>(raw: Record<string, unknown>, key: K): Partial<Record<K, string>> {
  return typeof raw[key] === "string" ? ({ [key]: raw[key] } as Partial<Record<K, string>>) : {};
}

function pickObj<K extends string>(
  raw: Record<string, unknown>,
  key: K,
): Partial<Record<K, Record<string, unknown>>> {
  return isPlainObject(raw[key]) ? ({ [key]: raw[key] } as Partial<Record<K, Record<string, unknown>>>) : {};
}

function checkMetadata(pkg: ParsedPackageJson): CheckResult {
  const missing: string[] = [];
  if (!pkg.name?.trim()) missing.push("name");
  if (!pkg.version?.trim()) missing.push("version");
  if (!pkg.description?.trim()) missing.push("description");
  if (!pkg.license?.trim()) missing.push("license");
  if (!extractRepoSlug(pkg.repository)) missing.push("repository");

  if (missing.length > 0) {
    return {
      id: "package.metadata",
      category: "package",
      status: "fail",
      severity: "error",
      path: "package.json",
      message: `package.json is missing required metadata field(s): ${missing.join(", ")}.`,
      remediation: "Populate name, version, description, license, and repository in package.json.",
    };
  }
  return {
    id: "package.metadata",
    category: "package",
    status: "pass",
    severity: "info",
    path: "package.json",
    message: "package.json includes name, version, description, license, and repository.",
  };
}

function checkEngines(pkg: ParsedPackageJson): CheckResult {
  const nodeEngine = pkg.engines && typeof pkg.engines.node === "string" ? pkg.engines.node.trim() : "";
  if (!nodeEngine) {
    return {
      id: "package.engines",
      category: "package",
      status: "fail",
      severity: "error",
      path: "package.json",
      message: "package.json is missing engines.node.",
      remediation: 'Declare a minimum supported Node.js version, e.g. "engines": { "node": ">=22.12.0" }.',
    };
  }
  return {
    id: "package.engines",
    category: "package",
    status: "pass",
    severity: "info",
    path: "package.json",
    message: `package.json declares engines.node (${nodeEngine}).`,
  };
}

function checkFilesAllowlist(pkg: ParsedPackageJson): CheckResult {
  if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
    return {
      id: "package.files-allowlist",
      category: "package",
      status: "fail",
      severity: "error",
      path: "package.json",
      message: 'package.json is missing a non-empty "files" allowlist.',
      remediation: 'Add a "files" array (e.g. ["dist", "README.md", "LICENSE"]) so tests and local files are never published.',
    };
  }
  return {
    id: "package.files-allowlist",
    category: "package",
    status: "pass",
    severity: "info",
    path: "package.json",
    message: `package.json defines an explicit files allowlist (${String(pkg.files.length)} entries).`,
  };
}

function checkExports(pkg: ParsedPackageJson): CheckResult {
  if (pkg.exports === undefined || pkg.exports === null) {
    return {
      id: "package.exports",
      category: "package",
      status: "warn",
      severity: "warn",
      path: "package.json",
      message: 'package.json does not define an explicit "exports" map.',
      remediation: 'Define "exports" in package.json to control public entry points and TypeScript types.',
    };
  }
  return {
    id: "package.exports",
    category: "package",
    status: "pass",
    severity: "info",
    path: "package.json",
    message: "package.json defines an explicit exports map.",
  };
}

function checkNoInstallSpam(pkg: ParsedPackageJson): CheckResult {
  const scripts = pkg.scripts ?? {};
  const installHooks = ["preinstall", "install", "postinstall"].filter(
    (hook) => Object.prototype.hasOwnProperty.call(scripts, hook) && typeof scripts[hook] === "string",
  );
  if (installHooks.length > 0) {
    return {
      id: "package.no-postinstall",
      category: "package",
      status: "fail",
      severity: "error",
      path: "package.json",
      message: `package.json defines lifecycle install script(s): ${installHooks.join(", ")}.`,
      remediation: "Remove preinstall/install/postinstall scripts to avoid install-time banners and supply-chain risk.",
    };
  }
  return {
    id: "package.no-postinstall",
    category: "package",
    status: "pass",
    severity: "info",
    path: "package.json",
    message: "No preinstall/install/postinstall scripts present.",
  };
}

function checkScripts(pkg: ParsedPackageJson): CheckResult {
  const scripts = pkg.scripts ?? {};
  const required = ["build", "test"];
  const missing = required.filter(
    (name) => !Object.prototype.hasOwnProperty.call(scripts, name) || typeof scripts[name] !== "string",
  );
  if (missing.length > 0) {
    return {
      id: "package.scripts",
      category: "package",
      status: "fail",
      severity: "error",
      path: "package.json",
      message: `package.json is missing required script(s): ${missing.join(", ")}.`,
      remediation: "Add build, test, typecheck, lint, and verify scripts in package.json.",
    };
  }
  const hasTypecheckOrVerify =
    typeof scripts.typecheck === "string" || typeof scripts.verify === "string" || typeof scripts.lint === "string";
  if (!hasTypecheckOrVerify) {
    return {
      id: "package.scripts",
      category: "package",
      status: "warn",
      severity: "warn",
      path: "package.json",
      message: "package.json has build and test, but no typecheck, lint, or verify script.",
      remediation: "Add typecheck, lint, and verify scripts for deterministic local and CI gates.",
    };
  }
  return {
    id: "package.scripts",
    category: "package",
    status: "pass",
    severity: "info",
    path: "package.json",
    message: "package.json defines build, test, and verification scripts.",
  };
}

function checkRuntimeDeps(pkg: ParsedPackageJson): CheckResult {
  const count = pkg.dependencies ? Object.keys(pkg.dependencies).length : 0;
  if (count > 10) {
    return {
      id: "package.runtime-deps",
      category: "package",
      status: "warn",
      severity: "warn",
      path: "package.json",
      message: `package.json declares ${String(count)} runtime dependencies (consider trimming for smaller supply-chain surface).`,
      remediation: "Prefer Node.js built-ins or minimal, audited runtime dependencies.",
    };
  }
  return {
    id: "package.runtime-deps",
    category: "package",
    status: "pass",
    severity: "info",
    path: "package.json",
    message: `Lean runtime dependency footprint (${String(count)} runtime dependencies).`,
  };
}

/** Extract "owner/repo" slug from package.json repository field if it points to GitHub. */
export function extractRepoSlug(repository: unknown): string | null {
  let rawUrl = "";
  if (typeof repository === "string") {
    rawUrl = repository.trim();
  } else if (isPlainObject(repository) && typeof repository.url === "string") {
    rawUrl = repository.url.trim();
  }
  if (!rawUrl) return null;
  const ghMatch = /github\.com[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?:[#/?]|$)/i.exec(rawUrl);
  if (ghMatch?.[1]) return ghMatch[1];
  const shortMatch = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/.exec(rawUrl);
  return shortMatch?.[1] ?? null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

