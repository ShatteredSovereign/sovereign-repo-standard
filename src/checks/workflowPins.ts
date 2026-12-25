/**
 * FM-015 workflow supply-chain rules: immutable action references and
 * least-privilege top-level workflow permissions.
 *
 * Parsing is linear and line-based (no YAML engine) so hostile workflow YAML
 * cannot trigger ReDoS, and unreadable or truncated workflow files fail closed.
 *
 * @packageDocumentation
 */

/** A workflow file with comment-stripped lines, or a read failure. */
export interface WorkflowSource {
  readonly filePath: string;
  readonly lines: readonly string[] | null;
  readonly truncated: boolean;
}

const SHA_REF_RE = /^[0-9a-fA-F]{40}$/;
const DOCKER_DIGEST_RE = /@sha256:[0-9a-f]{64}$/;
const USES_KEY_RE = /(?:^|[\s\-[{,])["']?uses["']?\s*:\s*(.*)$/;
const TOP_PERMISSIONS_RE = /^(?:["']?permissions["']?)\s*:\s*(.*)$/;
const PERMISSION_ENTRY_RE = /^["']?([A-Za-z-]+)["']?\s*:\s*["']?([A-Za-z-]+)["']?\s*,?\s*$/;

/** Describe why a workflow file cannot be trusted as fully scanned, if so. */
export function workflowReadFailure(wf: WorkflowSource): string | null {
  if (wf.lines === null) return `${wf.filePath} (unreadable)`;
  return wf.truncated ? `${wf.filePath} (truncated at maxFileBytes)` : null;
}

/** Collect third-party `uses:` references that are not pinned to an immutable digest. */
export function collectMutableActionRefs(wf: WorkflowSource): string[] {
  if (wf.lines === null) return [];
  const bad: string[] = [];
  for (let i = 0; i < wf.lines.length; i += 1) {
    const spec = readUsesSpec(wf.lines, i);
    if (spec === null) continue;
    const reason = classifyActionRef(spec);
    if (reason !== null) bad.push(`${wf.filePath}:${String(i + 1)} ${spec} (${reason})`);
  }
  return bad;
}

function readUsesSpec(lines: readonly string[], i: number): string | null {
  const match = USES_KEY_RE.exec(lines[i] ?? "");
  if (match === null) return null;
  const inline = unquoteYamlScalar(match[1] ?? "");
  if (inline.length > 0) return inline;
  return unquoteYamlScalar(nextContentLine(lines, i));
}

function nextContentLine(lines: readonly string[], i: number): string {
  for (let j = i + 1; j < lines.length; j += 1) {
    const text = (lines[j] ?? "").trim();
    if (text.length > 0) return text;
  }
  return "";
}

function unquoteYamlScalar(raw: string): string {
  const text = raw.trim().replace(/[,}]\s*$/, "").trim();
  const first = text[0];
  if ((first === '"' || first === "'") && text.endsWith(first) && text.length >= 2) {
    return text.slice(1, -1).trim();
  }
  return text.split(/\s/)[0] ?? "";
}

/** Return a failure reason when an action reference is mutable, or null when immutable or local. */
export function classifyActionRef(spec: string): string | null {
  if (spec.startsWith("./") || spec.startsWith("../")) return null;
  if (spec.startsWith("docker://")) {
    return DOCKER_DIGEST_RE.test(spec) ? null : "docker image not pinned by @sha256 digest";
  }
  if (spec.startsWith("${{")) return "dynamic expression cannot be verified as pinned";
  const atIdx = spec.lastIndexOf("@");
  if (atIdx === -1) return "unpinned";
  const ref = spec.slice(atIdx + 1);
  return SHA_REF_RE.test(ref) ? null : "mutable ref; pin to a full 40-character commit SHA";
}

/** Describe top-level permission problems in one workflow, if any. */
export function topLevelPermissionIssue(wf: WorkflowSource): string | null {
  if (wf.lines === null) return null;
  const idx = wf.lines.findIndex((line) => TOP_PERMISSIONS_RE.test(line));
  if (idx === -1) return `${wf.filePath} (no top-level permissions block)`;
  const writes = collectTopLevelWrites(wf.lines, idx);
  return writes.length > 0 ? `${wf.filePath} (top-level ${writes.join(", ")})` : null;
}

function collectTopLevelWrites(lines: readonly string[], idx: number): string[] {
  const inline = (TOP_PERMISSIONS_RE.exec(lines[idx] ?? "")?.[1] ?? "").trim();
  if (inline.length > 0) return scalarOrFlowWrites(inline);
  return indentedBlock(lines, idx)
    .map((line) => permissionEntryWrite(line.trim()))
    .filter((w): w is string => w !== null);
}

function indentedBlock(lines: readonly string[], idx: number): string[] {
  const block: string[] = [];
  for (let j = idx + 1; j < lines.length; j += 1) {
    const line = lines[j] ?? "";
    if (line.trim().length === 0) continue;
    if (!/^\s/.test(line)) break;
    block.push(line);
  }
  return block;
}

function scalarOrFlowWrites(inline: string): string[] {
  const scalar = inline.replace(/^["']|["']$/g, "").trim();
  if (scalar === "write-all") return ["write-all"];
  if (!scalar.startsWith("{")) return [];
  return scalar
    .replace(/^\{|\}$/g, "")
    .split(",")
    .map((part) => permissionEntryWrite(part.trim()))
    .filter((w): w is string => w !== null);
}

function permissionEntryWrite(text: string): string | null {
  if (text === "write-all") return "write-all";
  const m = PERMISSION_ENTRY_RE.exec(text);
  if (m === null) return null;
  return m[2] === "write" ? `${m[1] ?? ""}: write` : null;
}
