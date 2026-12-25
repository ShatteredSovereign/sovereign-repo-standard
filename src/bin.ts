#!/usr/bin/env node
/**
 * Executable entrypoint for the sovereign-repo-standard CLI.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./cli.js";
import { buildAgeHintLine, TOOL_RELEASE_DATE } from "./updateNotice.js";

function readPackageVersion(): string {
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(dir, "..", "package.json");
    const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "0.7.0";
  } catch {
    return "0.7.0";
  }
}

const isCi = Boolean(process.env.CI && process.env.CI !== "false" && process.env.CI !== "0");
const isInteractive = Boolean(process.stdout.isTTY) && !isCi;
const version = readPackageVersion();

const exitCode = await runCli(process.argv.slice(2), {
  stdout: (chunk) => process.stdout.write(chunk),
  stderr: (chunk) => process.stderr.write(chunk),
  isInteractive,
  isCi,
  version,
  ...(process.argv[1] !== undefined ? { scriptPath: process.argv[1] } : {}),
  env: process.env,
});

// Offline build-age hint: stderr only, interactive terminals only, zero network calls.
const ageHint = buildAgeHintLine({
  toolName: "sovereign-repo-standard",
  version,
  releaseDate: TOOL_RELEASE_DATE,
  now: new Date(),
  isStderrTty: Boolean(process.stderr.isTTY),
  argv: process.argv.slice(2),
  env: process.env,
});
if (ageHint !== null) process.stderr.write(ageHint + "\n");

process.exitCode = exitCode;
