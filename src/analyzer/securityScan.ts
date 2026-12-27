/**
 * Deterministic, zero-LLM security scanner for untrusted text and repositories.
 *
 * Detects Trojan Source bidirectional overrides, Unicode tag-block stealth
 * payloads, zero-width characters, prompt-injection directives, and source/test
 * sabotage patterns. Exports scanUntrustedText for direct reuse in LLM harnesses.
 *
 * @packageDocumentation
 */

import { DEFAULT_SECURITY_CONFIG } from "../config.js";
import { DEFAULT_MAX_FILE_BYTES, readRepoFileBounded } from "../fsSafe.js";
import { isProductionSourceFile, rootsOrDefault } from "../sourceRoots.js";
import type {
  RepoSecurityScanResult,
  ScanUntrustedTextOptions,
  SecurityConfig,
  SecurityFinding,
  SecurityScanOptions,
  UntrustedTextScanResult,
} from "../types.js";
import { scanPromptInjectionText } from "./promptInjection.js";
import { scanSourceSabotage } from "./sabotageScan.js";

export { scanSourceSabotage } from "./sabotageScan.js";
export type { SabotageScanOptions } from "./sabotageScan.js";

/** Cap on invisible-Unicode findings recorded per file. */
const MAX_UNICODE_FINDINGS = 25;
/** Characters of context kept after a finding in its excerpt. */
const EXCERPT_AFTER_CHARS = 24;

/** Result of scanning text for invisible / Trojan Source Unicode characters. */
export interface InvisibleUnicodeResult {
  readonly findings: readonly SecurityFinding[];
  readonly sanitizedText: string;
  readonly removedCount: number;
}

const SUSPICIOUS_UNICODE_RE = /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/u;
const TEXT_SCAN_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|md|yml|yaml|json|txt|html)$/i;
const TEST_CODE_RE = /^(?:test|tests|__tests__)\/.*\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$|\.(?:test|spec)\.[cm]?[jt]sx?$/;

/**
 * Scan untrusted text (e.g., extracted PDF/spreadsheet text, Markdown, comments)
 * for invisible Unicode payloads and prompt-injection directives before LLM use.
 */
export function scanUntrustedText(
  text: string,
  options: ScanUntrustedTextOptions = {},
): UntrustedTextScanResult {
  const checkUnicode = options.scanInvisibleUnicode ?? true;
  const checkInjection = options.scanPromptInjection ?? true;
  const threshold = options.promptInjectionThreshold ?? DEFAULT_SECURITY_CONFIG.promptInjectionThreshold;

  const unicodeRes = checkUnicode
    ? scanInvisibleUnicode(text)
    : { findings: [], sanitizedText: text, removedCount: 0 };
  const injectionRes = checkInjection
    ? scanPromptInjectionText(unicodeRes.sanitizedText, threshold)
    : { findings: [], maxScore: 0 };

  const findings = [...unicodeRes.findings, ...injectionRes.findings];
  return {
    safe: findings.length === 0,
    findings,
    sanitizedText: unicodeRes.sanitizedText,
    invisibleCharsRemoved: unicodeRes.removedCount,
    injectionScore: injectionRes.maxScore,
  };
}

/** Detect and strip Trojan Source bidi overrides, Unicode tag blocks, and zero-width chars. */
export function scanInvisibleUnicode(text: string): InvisibleUnicodeResult {
  if (!SUSPICIOUS_UNICODE_RE.test(text)) {
    return { findings: [], sanitizedText: text, removedCount: 0 };
  }
  const state = { findings: [] as SecurityFinding[], kept: [] as string[], removedCount: 0, line: 1 };
  for (let i = 0; i < text.length; ) {
    i += processUnicodeStep(text, i, state);
  }
  return { findings: state.findings, sanitizedText: state.kept.join(""), removedCount: state.removedCount };
}

function processUnicodeStep(
  text: string,
  offset: number,
  state: { findings: SecurityFinding[]; kept: string[]; removedCount: number; line: number },
): number {
  const cp = text.codePointAt(offset) ?? 0;
  const step = cp > 0xffff ? 2 : 1;
  if (cp === 10) state.line += 1;
  const kind = classifySuspiciousCodePoint(cp, offset);
  if (kind === null) {
    state.kept.push(text.slice(offset, offset + step));
    return step;
  }
  state.removedCount += 1;
  recordUnicodeHit(state.findings, text, { cp, i: offset, line: state.line, kind });
  return step;
}

/** Scan repository files for invisible Unicode, prompt-injection, and sabotage signals. */
export function scanRepoSecurity(
  rootDir: string,
  files: readonly string[],
  options: SecurityScanOptions = {},
): RepoSecurityScanResult {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const cfg: SecurityConfig = { ...DEFAULT_SECURITY_CONFIG, ...options.config };
  const ignored = new Set(cfg.ignorePaths);
  const buckets: SecurityBuckets = {
    ignoredPi: new Set(cfg.ignorePromptInjectionPaths),
    sourceRoots: rootsOrDefault(options.sourceRoots),
    invisibleUnicodeFindings: [],
    promptInjectionFindings: [],
    sabotageFindings: [],
  };
  let filesScanned = 0;
  const unreadableFiles: string[] = [];
  const truncatedFiles: string[] = [];

  const textFiles = files.filter((f) => TEXT_SCAN_EXT_RE.test(f));
  const candidates = textFiles.filter((f) => !ignored.has(f));
  const skippedIgnored = textFiles.length - candidates.length;
  for (const file of candidates) {
    const readRes = readRepoFileBounded(rootDir, file, maxFileBytes);
    if (readRes.content === null) {
      unreadableFiles.push(file);
      continue;
    }
    if (readRes.truncated) truncatedFiles.push(file);
    filesScanned += 1;
    collectFileSecurityFindings(file, readRes.content, cfg, buckets);
  }

  const totalFindings =
    buckets.invisibleUnicodeFindings.length +
    buckets.promptInjectionFindings.length +
    buckets.sabotageFindings.length;
  const safe = totalFindings === 0 && unreadableFiles.length === 0 && truncatedFiles.length === 0;
  return {
    safe,
    filesScanned,
    filesCandidate: candidates.length,
    skippedIgnored,
    unreadableFiles,
    truncatedFiles,
    invisibleUnicodeFindings: buckets.invisibleUnicodeFindings,
    promptInjectionFindings: buckets.promptInjectionFindings,
    sabotageFindings: buckets.sabotageFindings,
  };
}

interface SecurityBuckets {
  readonly ignoredPi: ReadonlySet<string>;
  readonly sourceRoots: readonly string[];
  readonly invisibleUnicodeFindings: SecurityFinding[];
  readonly promptInjectionFindings: SecurityFinding[];
  readonly sabotageFindings: SecurityFinding[];
}

function collectFileSecurityFindings(
  file: string,
  content: string,
  cfg: SecurityConfig,
  buckets: SecurityBuckets,
): void {
  const unicode = scanInvisibleUnicode(content);
  for (const f of unicode.findings) buckets.invisibleUnicodeFindings.push({ ...f, file });

  if (!buckets.ignoredPi.has(file)) {
    const pi = scanPromptInjectionText(unicode.sanitizedText, cfg.promptInjectionThreshold);
    for (const f of pi.findings) buckets.promptInjectionFindings.push({ ...f, file });
  }

  const isSrc = isProductionSourceFile(file, buckets.sourceRoots);
  const isTest = TEST_CODE_RE.test(file);
  if (isSrc || isTest) {
    const sab = scanSourceSabotage(file, content, {
      allowChildProcess: isChildProcessAllowed(file, cfg.allowChildProcess),
      maxEntropyBlobChars: cfg.maxEntropyBlobChars,
      isTestFile: isTest,
    });
    buckets.sabotageFindings.push(...sab);
  }
}

function recordUnicodeHit(
  findings: SecurityFinding[],
  text: string,
  hit: { readonly cp: number; readonly i: number; readonly line: number; readonly kind: { readonly ruleId: string; readonly label: string } },
): void {
  if (findings.length >= MAX_UNICODE_FINDINGS) return;
  findings.push({
    category: "invisible-unicode",
    ruleId: hit.kind.ruleId,
    severity: "error",
    line: hit.line,
    offset: hit.i,
    signal: hit.kind.label + " (U+" + hit.cp.toString(16).toUpperCase().padStart(4, "0") + ")",
    excerpt: text.slice(Math.max(0, hit.i - 16), Math.min(text.length, hit.i + EXCERPT_AFTER_CHARS)).replace(/\s+/g, " "),
  });
}

function isChildProcessAllowed(file: string, policy: boolean | readonly string[]): boolean {
  if (typeof policy === "boolean") return policy;
  return policy.includes(file);
}

const UNICODE_RULES: readonly { readonly lo: number; readonly hi: number; readonly ruleId: string; readonly label: string }[] = [
  { lo: 0x202a, hi: 0x202e, ruleId: "unicode.trojan-bidi", label: "Trojan Source bidi override" },
  { lo: 0x2066, hi: 0x2069, ruleId: "unicode.trojan-bidi", label: "Trojan Source bidi override" },
  { lo: 0x061c, hi: 0x061c, ruleId: "unicode.trojan-bidi", label: "Trojan Source bidi override" },
  { lo: 0xe0000, hi: 0xe007f, ruleId: "unicode.tag-block", label: "Unicode Tag block stealth character" },
  { lo: 0x200b, hi: 0x200f, ruleId: "unicode.zero-width", label: "invisible zero-width character" },
  { lo: 0x2060, hi: 0x2064, ruleId: "unicode.zero-width", label: "invisible zero-width character" },
];

function classifySuspiciousCodePoint(
  cp: number,
  offset: number,
): { readonly ruleId: string; readonly label: string } | null {
  for (const rule of UNICODE_RULES) {
    if (cp >= rule.lo && cp <= rule.hi) return { ruleId: rule.ruleId, label: rule.label };
  }
  if (cp === 0xfeff && offset > 0) {
    return { ruleId: "unicode.mid-file-bom", label: "non-leading BOM character" };
  }
  return null;
}
