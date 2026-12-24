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

function readPackageVersion(): string {
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(dir, "..", "package.json");
    const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "0.1.1";
  } catch {
    return "0.1.1";
  }
}

const isCi = Boolean(process.env.CI && process.env.CI !== "false" && process.env.CI !== "0");
const isInteractive = Boolean(process.stdout.isTTY) && !isCi;

const exitCode = await runCli(process.argv.slice(2), {
  stdout: (chunk) => process.stdout.write(chunk),
  stderr: (chunk) => process.stderr.write(chunk),
  isInteractive,
  isCi,
  version: readPackageVersion(),
});

process.exitCode = exitCode;
