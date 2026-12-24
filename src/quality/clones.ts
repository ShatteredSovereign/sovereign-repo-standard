/**
 * Deterministic copy-paste clone detector (v0.4.0, hygiene.code-clones).
 *
 * Normalizes identifiers and literals, hashes fixed-size token windows with a
 * rolling double hash, and verifies candidate matches token by token so hash
 * collisions cannot produce false reports.
 *
 * @packageDocumentation
 */

import type { Token } from "../analyzer/tokenizer.js";
import type { QualityHit, RepoModel, SourceUnit } from "./model.js";

function normalizeToken(tok: Token): string {
  if (tok.kind === "string") return "$S";
  if (tok.kind === "number") return "$N";
  if (tok.kind === "regex") return "$R";
  if (tok.kind === "ident") return KEYWORDS.has(tok.value) ? tok.value : "$I";
  return tok.value;
}

interface WindowPos {
  readonly unit: number;
  readonly index: number;
}

const KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "switch", "case", "break", "continue",
  "new", "typeof", "instanceof", "in", "of", "await", "async", "class", "extends", "import", "export", "from", "as",
  "try", "catch", "finally", "throw", "this", "null", "undefined", "true", "false", "void", "delete", "yield",
  "interface", "type", "readonly", "keyof", "satisfies", "default", "do", "static", "public", "private", "protected",
]);

const MIN_DISTINCT_RAW_TOKENS = 12;

const HASH_BASE_A = 131;
const HASH_BASE_B = 137;
const HASH_MOD_A = 2_147_483_647;
const HASH_MOD_B = 2_147_483_629;

interface PreparedStream {
  readonly raw: readonly Token[];
  readonly ids: Int32Array;
  readonly literal: Uint8Array;
}

function prepareStream(raw: readonly Token[]): PreparedStream {
  const vocab = new Map<string, number>();
  const ids = new Int32Array(raw.length);
  const literal = new Uint8Array(raw.length);
  for (let k = 0; k < raw.length; k += 1) {
    const tok = raw[k];
    if (tok === undefined) continue;
    const norm = normalizeToken(tok);
    let id = vocab.get(norm);
    if (id === undefined) {
      id = vocab.size + 1;
      vocab.set(norm, id);
    }
    ids[k] = id;
    literal[k] = tok.kind === "string" || tok.kind === "number" ? 1 : 0;
  }
  return { raw, ids, literal };
}

class WindowStats {
  private readonly counts = new Map<string, number>();
  private literals = 0;

  add(stream: PreparedStream, k: number): void {
    const value = stream.raw[k]?.value ?? "";
    this.counts.set(value, (this.counts.get(value) ?? 0) + 1);
    this.literals += stream.literal[k] ?? 0;
  }

  remove(stream: PreparedStream, k: number): void {
    const value = stream.raw[k]?.value ?? "";
    const next = (this.counts.get(value) ?? 1) - 1;
    if (next <= 0) this.counts.delete(value);
    else this.counts.set(value, next);
    this.literals -= stream.literal[k] ?? 0;
  }

  informative(size: number): boolean {
    return this.literals * 3 <= size && this.counts.size >= MIN_DISTINCT_RAW_TOKENS;
  }
}

interface WindowPair {
  readonly a: PreparedStream;
  readonly ai: number;
  readonly b: PreparedStream;
  readonly bi: number;
}

function sameWindow(p: WindowPair, size: number): boolean {
  for (let k = 0; k < size; k += 1) {
    if (p.a.ids[p.ai + k] !== p.b.ids[p.bi + k]) return false;
  }
  return true;
}

interface CloneScan {
  readonly streams: readonly PreparedStream[];
  readonly seen: Map<number, WindowPos[]>;
  readonly reported: Set<string>;
  readonly hits: QualityHit[];
}

interface WindowRef {
  readonly s: number;
  readonly i: number;
  readonly size: number;
}

function shouldSkipClone(first: WindowPos, w: WindowRef, a: SourceUnit | undefined, b: SourceUnit | undefined): boolean {
  if (a === undefined || b === undefined) return true;
  return first.unit === w.s && w.i - first.index < w.size;
}

function findMatch(scan: CloneScan, bucket: readonly WindowPos[], w: WindowRef): WindowPos | null {
  const { s, i, size } = w;
  const here = scan.streams[s];
  if (here === undefined) return null;
  for (const pos of bucket) {
    const there = scan.streams[pos.unit];
    if (there !== undefined && sameWindow({ a: there, ai: pos.index, b: here, bi: i }, size)) return pos;
  }
  return null;
}

function bucketFor(scan: CloneScan, hash: number): WindowPos[] {
  const existing = scan.seen.get(hash);
  if (existing !== undefined) return existing;
  const created: WindowPos[] = [];
  scan.seen.set(hash, created);
  return created;
}

function considerWindow(model: RepoModel, scan: CloneScan, w: WindowRef, hash: number): void {
  const { s, i, size } = w;
  const bucket = bucketFor(scan, hash);
  const first = findMatch(scan, bucket, w);
  if (first === null) return void bucket.push({ unit: s, index: i });
  const a = model.src[first.unit];
  const b = model.src[s];
  const pairKey = String(first.unit) + ":" + String(s);
  if (a === undefined || b === undefined) return;
  if (shouldSkipClone(first, w, a, b) || scan.reported.has(pairKey)) return;
  scan.reported.add(pairKey);
  scan.hits.push({
    file: b.file,
    line: b.tokens[i]?.line ?? 1,
    detail: "duplicates " + String(size) + "-token block from " + a.file + ":" + String(a.tokens[first.index]?.line ?? 1),
  });
}

/** Detect duplicated normalized token blocks (copy-paste clones) across src/ modules. */
export function findCodeClones(model: RepoModel, windowSize: number): QualityHit[] {
  const streams = model.src.map((u) => prepareStream(u.tokens));
  const scan: CloneScan = { streams, seen: new Map(), reported: new Set(), hits: [] };
  for (let s = 0; s < streams.length; s += 1) {
    scanStream(model, scan, s, windowSize);
  }
  return scan.hits;
}

class RollingHash {
  private ha = 0;
  private hb = 0;
  private readonly powA: number;
  private readonly powB: number;

  constructor(size: number) {
    this.powA = powerMod(HASH_BASE_A, size, HASH_MOD_A);
    this.powB = powerMod(HASH_BASE_B, size, HASH_MOD_B);
  }

  push(id: number, outgoing: number | null): number {
    this.ha = stepHash(this.ha, id, outgoing, { base: HASH_BASE_A, pow: this.powA, mod: HASH_MOD_A });
    this.hb = stepHash(this.hb, id, outgoing, { base: HASH_BASE_B, pow: this.powB, mod: HASH_MOD_B });
    return this.ha * HASH_MOD_B + this.hb;
  }
}

function powerMod(base: number, exp: number, mod: number): number {
  let out = 1;
  for (let k = 0; k < exp; k += 1) out = (out * base) % mod;
  return out;
}

interface HashSpec {
  readonly base: number;
  readonly pow: number;
  readonly mod: number;
}

function stepHash(h: number, id: number, outgoing: number | null, spec: HashSpec): number {
  const { base, pow, mod } = spec;
  const next = (h * base + id) % mod;
  if (outgoing === null) return next;
  return (next - ((outgoing * pow) % mod) + mod) % mod;
}

function outgoingAt(ids: Int32Array, i: number, size: number): number | null {
  return i >= size ? (ids[i - size] ?? 0) : null;
}

function scanStream(model: RepoModel, scan: CloneScan, s: number, size: number): void {
  const stream = scan.streams[s];
  if (stream === undefined) return;
  const ids = stream.ids;
  const hash = new RollingHash(size);
  const stats = new WindowStats();
  for (let i = 0; i < ids.length; i += 1) {
    const value = hash.push(ids[i] ?? 0, outgoingAt(ids, i, size));
    stats.add(stream, i);
    if (i >= size) stats.remove(stream, i - size);
    const start = i - size + 1;
    if (start >= 0 && stats.informative(size)) considerWindow(model, scan, { s, i: start, size }, value);
  }
}
