/**
 * Configurable source and extension roots, POSIX path normalization, and
 * production-source file selection. Default scanning stays rooted at src/.
 *
 * @packageDocumentation
 */

/** Default single source root used when no explicit roots are configured. */
export const DEFAULT_SOURCE_ROOTS: readonly string[] = ["src"];

const CODE_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const DTS_RE = /\.d\.[cm]?ts$/;
const TEST_FILE_RE = /(?:^(?:test|tests|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$)/;
const TS_RE = /\.(?:ts|tsx|mts|cts)$/;
const INDEX_FILE_RE = /(?:^|\/)index\.[cm]?[jt]sx?$/;

/** Normalize a repository path to a deterministic POSIX relative form. */
export function toPosixRelPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/g, "");
}

/** Return true when `value` is a safe repository-relative path (no traversal). */
export function isSafeRepoRelPath(value: string): boolean {
  if (hasUnsafePathPrefix(value)) return false;
  const posix = toPosixRelPath(value);
  if (posix === "" || posix === ".") return true;
  return posix.split("/").every(isSafePathSegment);
}

function hasUnsafePathPrefix(value: string): boolean {
  if (value.includes("\0") || value.trim() === "") return true;
  if (value.startsWith("/") || value.startsWith("\\")) return true;
  return /^[A-Za-z]:/.test(value);
}

function isSafePathSegment(seg: string): boolean {
  return seg !== "" && seg !== "." && seg !== "..";
}

/** Deduplicate and POSIX-normalize a list of configured roots or input paths. */
export function normalizeRootList(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of values) {
    const posix = toPosixRelPath(raw.trim());
    if (posix.length === 0 || out.includes(posix)) continue;
    out.push(posix);
  }
  return out.sort();
}

/** Parse a comma-separated CLI roots value into normalized POSIX paths. */
export function parseRootFlag(value: string): string[] {
  return normalizeRootList(value.split(","));
}

/** Return configured roots, or the default `src/` root when none were supplied. */
export function rootsOrDefault(roots: readonly string[] | undefined): readonly string[] {
  return roots !== undefined ? roots : DEFAULT_SOURCE_ROOTS;
}

/** Return true when `file` lives under one of `roots`. */
export function isUnderSourceRoots(file: string, roots: readonly string[]): boolean {
  const posix = toPosixRelPath(file);
  for (const root of roots) {
    if (root === "." || root === "") return true;
    if (posix === root || posix.startsWith(`${root}/`)) return true;
  }
  return false;
}

/** Return true when `file` is a production TS/JS source file under `roots`. */
export function isProductionSourceFile(file: string, roots: readonly string[]): boolean {
  const posix = toPosixRelPath(file);
  if (!isUnderSourceRoots(posix, roots)) return false;
  return CODE_RE.test(posix) && !DTS_RE.test(posix) && !TEST_FILE_RE.test(posix);
}

/** Return true when `file` is a production TypeScript source file under `roots`. */
export function isTypeScriptSourceFile(file: string, roots: readonly string[]): boolean {
  return isProductionSourceFile(file, roots) && TS_RE.test(toPosixRelPath(file));
}

/** Select sorted production source files that live under `roots`. */
export function selectProductionSourceFiles(
  files: readonly string[],
  roots: readonly string[],
): string[] {
  return files.filter((file) => isProductionSourceFile(file, roots)).map(toPosixRelPath).sort();
}

/** Select sorted production TypeScript files that live under `roots`. */
export function selectTypeScriptSourceFiles(
  files: readonly string[],
  roots: readonly string[],
): string[] {
  return files.filter((file) => isTypeScriptSourceFile(file, roots)).map(toPosixRelPath).sort();
}

/** Return true when `file` is a public index barrel for one of `roots`. */
export function isRootIndexFile(file: string, roots: readonly string[]): boolean {
  const posix = toPosixRelPath(file);
  if (!INDEX_FILE_RE.test(posix)) return false;
  return roots.some((root) => posix === `${root}/index.ts` || posix === `${root}/index.tsx` || posix === `${root}/index.js` || posix === `${root}/index.mts` || posix === `${root}/index.cts`);
}

/** Count production source files that live under one configured root. */
export function countSourceFilesUnderRoot(files: readonly string[], root: string): number {
  return files.filter((file) => isProductionSourceFile(file, [root])).length;
}
