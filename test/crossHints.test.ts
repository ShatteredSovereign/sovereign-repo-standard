import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/cli.js";

const tmpDirs: string[] = [];

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

function makeIo(): { io: CliIo; getOut: () => string; getErr: () => string } {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (c) => { out += c; },
      stderr: (c) => { err += c; },
      isInteractive: false,
      isCi: true,
    },
    getOut: () => out,
    getErr: () => err,
  };
}

describe("diagnostic cross-hints (stderr-only on real mismatch paths)", () => {
  it("hints sovereign-repo-guardrails on stderr when user runs secret-scanning subcommands", async () => {
    const { io, getOut, getErr } = makeIo();
    const code = await runCli(["scan-secrets"], io);
    expect(code).toBe(2);
    expect(getOut()).toBe("");
    expect(getErr()).toContain("sovereign-repo-guardrails");
    expect(getErr()).toContain("https://github.com/ShatteredSovereign/sovereign-repo-guardrails");
  });

  it("hints sovereign-mcp-auditor on stderr when user runs mcp audit subcommands", async () => {
    const { io, getOut, getErr } = makeIo();
    const code = await runCli(["audit-mcp"], io);
    expect(code).toBe(2);
    expect(getOut()).toBe("");
    expect(getErr()).toContain("sovereign-mcp-auditor");
  });

  it("hints sovereign-pdf-extract and sovereign-ooxml-text-extract when passed document files", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srs-hints-"));
    tmpDirs.push(dir);
    const pdf = path.join(dir, "sample.pdf");
    const docx = path.join(dir, "sample.docx");
    fs.writeFileSync(pdf, "%PDF-1.4");
    fs.writeFileSync(docx, "PK");

    const pdfRun = makeIo();
    expect(await runCli(["audit", pdf], pdfRun.io)).toBe(2);
    expect(pdfRun.getOut()).toBe("");
    expect(pdfRun.getErr()).toContain("sovereign-pdf-extract");

    const docxRun = makeIo();
    expect(await runCli(["audit", docx], docxRun.io)).toBe(2);
    expect(docxRun.getOut()).toBe("");
    expect(docxRun.getErr()).toContain("sovereign-ooxml-text-extract");
  });

  it("emits ZERO cross-hints on happy-path audit runs", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const { io, getOut, getErr } = makeIo();
    expect(await runCli(["audit", repoRoot, "--json"], io)).toBe(0);
    expect(getErr()).toBe("");
    // Happy-path JSON names sovereign-repo-guardrails only inside the composed guardrails.* check ids.
    const ids = (JSON.parse(getOut()) as { checks: { id: string }[] }).checks.map((c) => c.id);
    expect(ids.filter((id) => id.startsWith("guardrails."))).toHaveLength(4);
    expect(getOut()).not.toContain("For secret scanning and repo guardrails");
  }, 20_000);
});
