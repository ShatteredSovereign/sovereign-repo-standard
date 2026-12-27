/**
 * Repository scaffolding for `init` and `audit --fix`.
 * Generates missing standard docs, CI/release workflows, and GitHub templates
 * safely inside the target repository root.
 *
 * @packageDocumentation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { extractRepoSlug } from "./checks/packageJson.js";
import { readRepoFileBounded, resolveContainedPath } from "./fsSafe.js";
import { buildPrGateWorkflow } from "./prGate.js";
import type { ScaffoldFileAction, ScaffoldOptions, ScaffoldResult } from "./types.js";

interface TemplateVars {
  readonly owner: string;
  readonly repoName: string;
  readonly author: string;
  readonly year: string;
}

/**
 * Scaffold missing standard repository files inside targetDir.
 * Never overwrites existing files unless `options.force` is true.
 */
export function scaffoldRepo(targetDir: string, options: ScaffoldOptions = {}): ScaffoldResult {
  const resolvedRoot = path.resolve(targetDir);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error(`Target path is not an existing directory: ${targetDir}`);
  }
  const vars = resolveTemplateVars(resolvedRoot, options);
  const templates = buildTemplates(vars, options.prGate ?? false);
  const dryRun = options.dryRun ?? false;
  const force = options.force ?? false;
  const actions = Object.entries(templates).map(([relPath, contents]) =>
    applyTemplateFile({ resolvedRoot, relPath, contents, dryRun, force }),
  );
  return { dryRun, actions };
}

interface ApplyTemplateInput {
  readonly resolvedRoot: string;
  readonly relPath: string;
  readonly contents: string;
  readonly dryRun: boolean;
  readonly force: boolean;
}

function applyTemplateFile(inp: ApplyTemplateInput): ScaffoldFileAction {
  const absTarget = resolveContainedPath(inp.resolvedRoot, inp.relPath);
  if (absTarget === null) {
    return { path: inp.relPath, action: "skipped", reason: "Path rejected by containment check" };
  }
  const exists = fs.existsSync(absTarget);
  if (exists && !inp.force) {
    return { path: inp.relPath, action: "skipped", reason: "Already exists" };
  }
  if (!inp.dryRun) {
    fs.mkdirSync(path.dirname(absTarget), { recursive: true });
    fs.writeFileSync(absTarget, inp.contents, "utf8");
  }
  return { path: inp.relPath, action: exists ? "overwritten" : "created" };
}

function resolveTemplateVars(rootDir: string, options: ScaffoldOptions): TemplateVars {
  const fromPkg = readPkgDefaults(rootDir);
  return {
    owner: options.owner ?? fromPkg.owner ?? "YOUR_GITHUB_ORG",
    repoName: options.name ?? fromPkg.name ?? path.basename(rootDir),
    author: options.author ?? "Infinite Systems LLC",
    year: String(new Date().getUTCFullYear()),
  };
}

function readPkgDefaults(rootDir: string): { readonly name?: string; readonly owner?: string } {
  const pkgRead = readRepoFileBounded(rootDir, "package.json", 256 * 1024);
  if (!pkgRead.exists || pkgRead.content === null) return {};
  try {
    const parsed = JSON.parse(pkgRead.content) as { name?: unknown; repository?: unknown };
    const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : undefined;
    const slug = extractRepoSlug(parsed.repository);
    const owner = slug?.split("/")[0] || undefined;
    return { ...(name !== undefined ? { name } : {}), ...(owner !== undefined ? { owner } : {}) };
  } catch {
    // intentional-fallback: malformed package.json falls back to directory name and explicit options.
    return {};
  }
}

function buildTemplates(v: TemplateVars, includePrGate: boolean): Record<string, string> {
  return {
    ...(includePrGate ? { ".github/workflows/pr-gate.yml": buildPrGateWorkflow() } : {}),
    LICENSE: buildMitLicense(v),
    "SECURITY.md": buildSecurityMd(v),
    "CONTRIBUTING.md": buildContributingMd(v),
    "CHANGELOG.md": buildChangelogMd(),
    ".editorconfig": buildEditorConfig(),
    ".gitignore": buildGitignore(),
    ".github/workflows/ci.yml": buildCiWorkflow(),
    ".github/workflows/release.yml": buildReleaseWorkflow(),
    ".github/ISSUE_TEMPLATE/bug_report.yml": buildBugReportTemplate(v),
    ".github/ISSUE_TEMPLATE/feature_request.yml": buildFeatureRequestTemplate(v),
    ".github/ISSUE_TEMPLATE/config.yml": buildIssueConfigTemplate(v),
    ".github/dependabot.yml": buildDependabotTemplate(),
  };
}

function buildMitLicense(v: TemplateVars): string {
  return `MIT License

Copyright (c) ${v.year} ${v.author}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
}

function buildSecurityMd(v: TemplateVars): string {
  return `# Security Policy

## Reporting a Vulnerability

Please report security issues privately using GitHub's
[private vulnerability reporting](https://github.com/${v.owner}/${v.repoName}/security/advisories/new)
for this repository. Please do not open a public issue or pull request for a vulnerability.

Include what is affected, minimal reproduction steps, and the expected impact. Do not include real credentials or private data.

## Supported Versions

Only the latest release on \`main\` is supported.
`;
}

function buildContributingMd(v: TemplateVars): string {
  return `# Contributing to ${v.repoName}

## Setup

\`\`\`sh
npm ci
npm run verify
\`\`\`

## Standards

- Keep modules deep and cohesive with strict TypeScript and zero lint warnings.
- Include unit, integration, stress, and red-team tests for new behavior.
- Document known limits honestly in README.md and CHANGELOG.md.
- Never commit secrets, tokens, or personal data.
`;
}

function buildChangelogMd(): string {
  return `# Changelog

All notable changes to this project are documented in this file.

The format is based on Keep a Changelog, and this project adheres to Semantic Versioning.

## [Unreleased]

### Features

- Initial release scaffolding.

### Bug fixes

### Tax-law updates

### Standards
`;
}

function buildEditorConfig(): string {
  return `root = true

[*]
indent_style = space
indent_size = 2
tab_width = 2
end_of_line = lf
charset = utf-8
trim_trailing_whitespace = true
insert_final_newline = true

[*.md]
trim_trailing_whitespace = false
`;
}

function buildGitignore(): string {
  return `node_modules/
dist/
coverage/
*.tgz
.DS_Store
`;
}

function buildCiWorkflow(): string {
  return `name: CI

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  verify:
    name: verify (\${{ matrix.os }}, node \${{ matrix.node-version }})
    runs-on: \${{ matrix.os }}
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, macos-latest, windows-latest]
        node-version: [22, 24]
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: \${{ matrix.node-version }}
          cache: npm
      - run: npm ci
      - run: npm run verify
`;
}

function buildReleaseWorkflow(): string {
  return `name: Release

on:
  push:
    tags:
      - "v*"

permissions:
  contents: read

jobs:
  publish:
    name: Publish to npm (OIDC)
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 24
          registry-url: "https://registry.npmjs.org"
          cache: npm
      - run: npm ci
      - run: npm run verify
      - run: npm publish --provenance --access public
`;
}

function buildBugReportTemplate(v: TemplateVars): string {
  return `name: Bug report
description: Something does not work as documented.
labels: [bug]
body:
  - type: markdown
    attributes:
      value: 'Do not paste API keys, tokens, passwords, or private data. Security problems go through the private reporting link on the issue chooser.'
  - type: textarea
    id: what-happened
    attributes:
      label: 'What happened?'
    validations:
      required: true
  - type: textarea
    id: expected
    attributes:
      label: 'What did you expect instead?'
    validations:
      required: true
  - type: textarea
    id: reproduce
    attributes:
      label: 'Steps or minimal example to reproduce'
    validations:
      required: true
  - type: input
    id: version
    attributes:
      label: 'Package version or commit'
    validations:
      required: true
  - type: input
    id: node
    attributes:
      label: 'Node.js version'
    validations:
      required: true
  - type: input
    id: os
    attributes:
      label: 'Operating system'
    validations:
      required: true
  - type: textarea
    id: logs
    attributes:
      label: 'Output or error messages'
      description: 'Paste only what is relevant for ${v.repoName}, with secrets removed.'
      render: text
    validations:
      required: false
`;
}

function buildFeatureRequestTemplate(v: TemplateVars): string {
  return `name: Feature request
description: Suggest an improvement for ${v.repoName}.
labels: [enhancement]
body:
  - type: textarea
    id: problem
    attributes:
      label: 'What problem are you trying to solve?'
    validations:
      required: true
  - type: textarea
    id: proposal
    attributes:
      label: 'What would you like to see?'
    validations:
      required: true
  - type: textarea
    id: alternatives
    attributes:
      label: 'What have you tried or considered instead?'
    validations:
      required: false
  - type: input
    id: version
    attributes:
      label: 'Package version or commit'
    validations:
      required: false
`;
}

function buildIssueConfigTemplate(v: TemplateVars): string {
  return `blank_issues_enabled: false
contact_links:
  - name: Report a security vulnerability (private)
    url: https://github.com/${v.owner}/${v.repoName}/security/advisories/new
    about: Use GitHub private vulnerability reporting. Please do not open a public issue for a security problem.
`;
}

function buildDependabotTemplate(): string {
  return `version: 2
updates:
  - package-ecosystem: npm
    directory: /
    schedule:
      interval: weekly
    open-pull-requests-limit: 5
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
    open-pull-requests-limit: 5
`;
}
