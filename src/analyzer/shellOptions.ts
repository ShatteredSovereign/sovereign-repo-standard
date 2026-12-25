/**
 * Shell-option detection for spawn/execFile/fork calls (FM-010).
 *
 * @packageDocumentation
 */

import type { FailureModeHit } from "./failOpenScan.js";
import type { Token } from "./tokenizer.js";

/** Flag spawn-family calls whose options enable a shell. */
export function inspectShellOption(
  tokens: readonly Token[],
  args: readonly (readonly [number, number])[],
  fn: string,
  line: number,
): FailureModeHit | null {
  for (const [s, e] of args) {
    const shellValue = findShellOption(tokens, s, e);
    if (shellValue !== null && shellValue !== "false") {
      return { line, detail: `${fn}() enables shell: ${shellValue} (FM-010)` };
    }
  }
  return null;
}

function findShellOption(tokens: readonly Token[], start: number, end: number): string | null {
  for (let i = start; i < end; i += 1) {
    const found = shellOptionAt(tokens, i, tokens[start]?.value === "{");
    if (found !== null) return found;
  }
  return null;
}

function shellOptionAt(tokens: readonly Token[], i: number, objectArg: boolean): string | null {
  if (objectArg && tokens[i]?.value === "..." && tokens[i - 1]?.value !== ".") return "spread options";
  const key = propertyKeyName(tokens, i);
  if (key !== "shell") return null;
  if (isComputedShellKey(tokens, i)) return describeShellValue(tokens[i + 3]);
  if (tokens[i + 1]?.value === ":") return describeShellValue(tokens[i + 2]);
  return isShorthandProperty(tokens, i) ? "shorthand" : null;
}

function isComputedShellKey(tokens: readonly Token[], i: number): boolean {
  if (tokens[i]?.kind !== "string" || tokens[i - 1]?.value !== "[") return false;
  return tokens[i + 1]?.value === "]" && tokens[i + 2]?.value === ":";
}

function propertyKeyName(tokens: readonly Token[], i: number): string | null {
  const tok = tokens[i];
  if (tok?.kind === "ident") return tok.value;
  if (tok?.kind === "string") return tok.value.slice(1, -1);
  return null;
}

function isShorthandProperty(tokens: readonly Token[], i: number): boolean {
  const prev = tokens[i - 1]?.value;
  const next = tokens[i + 1]?.value;
  return (prev === "{" || prev === ",") && (next === "}" || next === ",");
}

function describeShellValue(tok: Token | undefined): string {
  if (tok === undefined) return "unknown";
  if (tok.kind === "ident" && (tok.value === "false" || tok.value === "true")) return tok.value;
  return "non-literal";
}


