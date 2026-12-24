/**
 * package.json hygiene checks: metadata, exports, files allowlist, engines,
 * verification scripts, and postinstall-spam prevention.
 *
 * @packageDocumentation
 */

import { readRepoFileBounded } from "../fsSafe.js";
import type { CheckResult } from "../types.js";
import type { CheckContext } from "./docs.js";

/** Parsed package.json subset inspected by audit modules. */
export interface ParsedPackageJson {
  readonly name?: string;
  readonly version?: string;
  readonly description?: string;
  readonly license?: string;
  readonly type?: string;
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
  const read = readRepoFileBounded(ctx.rootDir, "package.json", ctx.maxFileBytes);
  if (!read.exists || read.content === null) {
    return {
      pkg: null,
      checks: [
        {
          id: "package.exists",
          category: "package",
          status: "fail",
          severity: "error",
          path: "package.json",
          message: "Missing package.json at repository root.",
          remediation: "Initialize a valid package.json with engines, files, exports, and repository metadata.",
        },
      ],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(read.content);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Invalid JSON";
    return {
      pkg: null,
      checks: [
        {
          id: "package.valid-json",
          category: "package",
          status: "fail",
          severity: "error",
          path: "package.json",
          message: `Malformed package.json: ${msg}`,
          remediation: "Fix JSON syntax errors in package.json.",
        },
      ],
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      pkg: null,
      checks: [
        {
          id: "package.valid-json",
          category: "package",
          status: "fail",
          severity: "error",
          path: "package.json",
          message: "package.json root value must be a JSON object.",
          remediation: "Ensure package.json contains a top-level JSON object.",
        },
      ],
    };
  }

  const pkg = toParsedPackage(parsed);
  const checks: CheckResult[] = [
    checkMetadata(pkg),
    checkEngines(pkg),
    checkFilesAllowlist(pkg),
    checkExports(pkg),
    checkNoInstallSpam(pkg),
    checkScripts(pkg),
    checkRuntimeDeps(pkg),
  ];
  return { pkg, checks };
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function ownString(obj: Record<string, unknown>, key: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) return undefined;
  const v = obj[key];
  return typeof v === "string" ? v : undefined;
}

function ownObject(obj: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) return undefined;
  const v = obj[key];
  return isPlainObject(v) ? v : undefined;
}

function toParsedPackage(raw: Record<string, unknown>): ParsedPackageJson {
  const name = ownString(raw, "name");
  const version = ownString(raw, "version");
  const description = ownString(raw, "description");
  const license = ownString(raw, "license");
  const type = ownString(raw, "type");
  const engines = ownObject(raw, "engines");
  const scripts = ownObject(raw, "scripts");
  const dependencies = ownObject(raw, "dependencies");

  return {
    ...(name !== undefined ? { name } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(license !== undefined ? { license } : {}),
    ...(type !== undefined ? { type } : {}),
    ...(Object.prototype.hasOwnProperty.call(raw, "exports") ? { exports: raw.exports } : {}),
    ...(Object.prototype.hasOwnProperty.call(raw, "bin") ? { bin: raw.bin } : {}),
    ...(Object.prototype.hasOwnProperty.call(raw, "files") ? { files: raw.files } : {}),
    ...(engines !== undefined ? { engines } : {}),
    ...(scripts !== undefined ? { scripts } : {}),
    ...(dependencies !== undefined ? { dependencies } : {}),
    ...(Object.prototype.hasOwnProperty.call(raw, "repository") ? { repository: raw.repository } : {}),
  };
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
