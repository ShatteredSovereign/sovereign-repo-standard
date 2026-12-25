/**
 * Optional TypeScript compiler API checks (when optional peer `typescript` is installed).
 *
 * Uses the real TypeScript TypeChecker to detect unhandled floating promises
 * (async calls / Thenables discarded as bare expression statements).
 * Gracefully skips when `typescript` is not installed; zero required runtime deps.
 *
 * @packageDocumentation
 */

import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import type * as TsApi from "typescript";
import type { CheckResult } from "../types.js";

/** Context required to run optional TypeScript type-aware checks. */
export interface TsTypeAwareContext {
  readonly rootDir: string;
  readonly files: readonly string[];
  /** Injectable TypeScript module for deterministic testing (pass null to simulate absent peer). */
  readonly tsModule?: typeof TsApi | null;
}

/** Single floating-promise finding from TypeScript TypeChecker analysis. */
export interface FloatingPromiseFinding {
  readonly file: string;
  readonly line: number;
  readonly snippet: string;
}

interface FileScanState {
  readonly ts: typeof TsApi;
  readonly checker: TsApi.TypeChecker;
  readonly sourceFile: TsApi.SourceFile;
  readonly relFile: string;
  readonly lines: readonly string[];
  readonly findings: FloatingPromiseFinding[];
}

const TS_SOURCE_RE = /^src\/.+\.(?:ts|tsx|mts|cts)$/;
const TEST_OR_DTS_RE = /(?:\.d\.[cm]?ts|\.(?:test|spec)\.[cm]?tsx?)$/;
const MAX_REPORTED = 6;
const SUPPRESS_RE = /\/\/\s*floating-promise-ok:/;
interface CachedSourceEntry {
  readonly mtimeMs: number;
  readonly size: number;
  readonly sourceFile: TsApi.SourceFile;
}

const SOURCE_FILE_CACHE = new Map<string, CachedSourceEntry>();
const OLD_PROGRAM_CACHE = new Map<string, TsApi.Program>();
const MAX_SOURCE_CACHE_ENTRIES = 512;
const MAX_PROGRAM_CACHE_ENTRIES = 16;

/** Run optional TypeScript compiler API checks (currently `types.floating-promises`). */
export function runTsTypeAwareChecks(ctx: TsTypeAwareContext): CheckResult[] {
  const ts = ctx.tsModule !== undefined ? ctx.tsModule : loadOptionalTypescript();
  if (ts === null) {
    return [
      {
        id: "types.floating-promises",
        category: "types",
        status: "skip",
        severity: "info",
        message: "Optional peer dependency 'typescript' is not installed; skipping type-aware floating-promise check.",
      },
    ];
  }

  const targetFiles = selectTargetTsFiles(ctx.files);
  if (targetFiles.length === 0) {
    return [
      {
        id: "types.floating-promises",
        category: "types",
        status: "skip",
        severity: "info",
        message: "No TypeScript source files under src/ in scope for type-aware floating-promise check.",
      },
    ];
  }

  const findings = findFloatingPromises(ts, ctx.rootDir, targetFiles);
  return [formatFloatingPromiseResult(findings, targetFiles.length)];
}

/** Detect floating promises in the specified repository-relative TS files using TS TypeChecker. */
export function findFloatingPromises(
  ts: typeof TsApi,
  rootDir: string,
  relFiles: readonly string[],
): FloatingPromiseFinding[] {
  const program = createTypeCheckProgram(ts, rootDir, relFiles);
  const checker = program.getTypeChecker();
  const findings: FloatingPromiseFinding[] = [];

  for (const rel of relFiles) {
    const abs = path.resolve(rootDir, rel);
    const sourceFile = program.getSourceFile(abs);
    if (sourceFile === undefined) continue;
    const lines = sourceFile.getFullText().split(/\r?\n/);
    scanSourceFile({ ts, checker, sourceFile, relFile: rel, lines, findings });
  }
  return findings;
}

function loadOptionalTypescript(): typeof TsApi | null {
  try {
    const req = createRequire(import.meta.url);
    return req("typescript") as typeof TsApi;
  } catch {
    // intentional-fallback: typescript is an optional peer dependency
    return null;
  }
}

function selectTargetTsFiles(files: readonly string[]): string[] {
  return files
    .filter((file) => TS_SOURCE_RE.test(file) && !TEST_OR_DTS_RE.test(file))
    .sort();
}

function createTypeCheckProgram(
  ts: typeof TsApi,
  rootDir: string,
  relFiles: readonly string[],
): TsApi.Program {
  const absFiles = relFiles.map((f) => path.resolve(rootDir, f));
  const options = resolveCompilerOptions(ts, rootDir);
  const oldProgram = OLD_PROGRAM_CACHE.get(rootDir);
  const program = ts.createProgram({
    rootNames: absFiles,
    options,
    host: createCachedHost(ts, options),
    ...(oldProgram !== undefined ? { oldProgram } : {}),
  });
  cacheProgram(rootDir, program);
  return program;
}

function resolveCompilerOptions(ts: typeof TsApi, rootDir: string): TsApi.CompilerOptions {
  const tsconfigPath = path.join(rootDir, "tsconfig.json");
  if (fs.existsSync(tsconfigPath)) {
    const parsed = loadProgramFromTsconfig(ts, tsconfigPath, rootDir);
    if (parsed !== null) return parsed.options;
  }
  return {
    target: ts.ScriptTarget.ES2022,
    lib: ["lib.es2015.promise.d.ts", "lib.es5.d.ts"],
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    skipDefaultLibCheck: true,
    types: [],
  };
}

function cacheProgram(rootDir: string, program: TsApi.Program): void {
  if (OLD_PROGRAM_CACHE.size >= MAX_PROGRAM_CACHE_ENTRIES && !OLD_PROGRAM_CACHE.has(rootDir)) {
    const oldestKey = OLD_PROGRAM_CACHE.keys().next().value;
    if (oldestKey !== undefined) OLD_PROGRAM_CACHE.delete(oldestKey);
  }
  OLD_PROGRAM_CACHE.set(rootDir, program);
}

function createCachedHost(ts: typeof TsApi, options: TsApi.CompilerOptions): TsApi.CompilerHost {
  const host = ts.createCompilerHost(options);
  const origGet = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate): TsApi.SourceFile | undefined => {
    const stat = statFileSafe(fileName);
    if (stat === null) return origGet(fileName, languageVersion, onError, shouldCreate);
    const key = `${String(languageVersion)}:${fileName}`;
    const cached = SOURCE_FILE_CACHE.get(key);
    if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.sourceFile;
    }
    const loaded = origGet(fileName, languageVersion, onError, shouldCreate);
    storeSourceCache(key, stat, loaded);
    return loaded;
  };
  return host;
}

function statFileSafe(fileName: string): { readonly mtimeMs: number; readonly size: number } | null {
  try {
    const st = fs.statSync(fileName);
    return { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    // intentional-fallback: missing or virtual TS lib path falls through to compiler host
    return null;
  }
}

function storeSourceCache(
  key: string,
  stat: { readonly mtimeMs: number; readonly size: number },
  loaded: TsApi.SourceFile | undefined,
): void {
  if (loaded === undefined) return;
  if (SOURCE_FILE_CACHE.size >= MAX_SOURCE_CACHE_ENTRIES && !SOURCE_FILE_CACHE.has(key)) {
    const oldestKey = SOURCE_FILE_CACHE.keys().next().value;
    if (oldestKey !== undefined) SOURCE_FILE_CACHE.delete(oldestKey);
  }
  SOURCE_FILE_CACHE.set(key, { mtimeMs: stat.mtimeMs, size: stat.size, sourceFile: loaded });
}

function loadProgramFromTsconfig(
  ts: typeof TsApi,
  tsconfigPath: string,
  rootDir: string,
): TsApi.ParsedCommandLine | null {
  const readRes = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (readRes.error !== undefined) return null;
  const parsed = ts.parseJsonConfigFileContent(readRes.config, ts.sys, rootDir);
  return { ...parsed, options: { ...parsed.options, noEmit: true, skipLibCheck: true } };
}

function scanSourceFile(state: FileScanState): void {
  const visit = (node: TsApi.Node): void => {
    if (state.ts.isExpressionStatement(node)) {
      checkExpressionStatement(state, node);
    }
    state.ts.forEachChild(node, visit);
  };
  state.ts.forEachChild(state.sourceFile, visit);
}

function checkExpressionStatement(
  state: FileScanState,
  stmt: TsApi.ExpressionStatement,
): void {
  const expr = unwrapParens(state.ts, stmt.expression);
  if (isHandledExpression(state.ts, expr)) return;
  const type = state.checker.getTypeAtLocation(expr);
  if (!isPromiseLikeType(state.checker, type, expr)) return;

  const line = state.sourceFile.getLineAndCharacterOfPosition(stmt.getStart(state.sourceFile)).line + 1;
  if (isSuppressedAtLine(state.lines, line)) return;
  const snippet = stmt.getText(state.sourceFile).replace(/\s+/g, " ").slice(0, 80);
  state.findings.push({ file: state.relFile, line, snippet });
}

function unwrapParens(ts: typeof TsApi, expr: TsApi.Expression): TsApi.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isHandledExpression(ts: typeof TsApi, expr: TsApi.Expression): boolean {
  if (ts.isVoidExpression(expr) || ts.isAwaitExpression(expr)) return true;
  if (ts.isBinaryExpression(expr) && isAssignmentToken(ts, expr.operatorToken.kind)) return true;
  return isRejectionHandledCall(ts, expr);
}

function isAssignmentToken(ts: typeof TsApi, kind: TsApi.SyntaxKind): boolean {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

function isRejectionHandledCall(ts: typeof TsApi, expr: TsApi.Expression): boolean {
  if (!ts.isCallExpression(expr) || !ts.isPropertyAccessExpression(expr.expression)) {
    return false;
  }
  const method = expr.expression.name.text;
  if (method === "catch") return true;
  return method === "then" && expr.arguments.length >= 2;
}

function isPromiseLikeType(
  checker: TsApi.TypeChecker,
  type: TsApi.Type,
  node: TsApi.Node,
): boolean {
  if (type.isUnion()) {
    return type.types.some((part) => isSinglePromiseLike(checker, part, node));
  }
  return isSinglePromiseLike(checker, type, node);
}

function isSinglePromiseLike(
  checker: TsApi.TypeChecker,
  type: TsApi.Type,
  node: TsApi.Node,
): boolean {
  const thenSymbol = type.getProperty("then");
  if (thenSymbol === undefined) return false;
  const thenType = checker.getTypeOfSymbolAtLocation(thenSymbol, node);
  return thenType.getCallSignatures().length > 0;
}

function isSuppressedAtLine(lines: readonly string[], line: number): boolean {
  const current = lines[line - 1] ?? "";
  const prev = line >= 2 ? (lines[line - 2] ?? "") : "";
  return SUPPRESS_RE.test(current) || SUPPRESS_RE.test(prev);
}

function formatFloatingPromiseResult(
  findings: readonly FloatingPromiseFinding[],
  fileCount: number,
): CheckResult {
  if (findings.length === 0) {
    return {
      id: "types.floating-promises",
      category: "types",
      status: "pass",
      severity: "info",
      message: `TypeScript TypeChecker found no unhandled floating promises across ${String(fileCount)} source file(s).`,
    };
  }
  const sample = findings
    .slice(0, MAX_REPORTED)
    .map((f) => `${f.file}:${String(f.line)} (${f.snippet})`)
    .join("; ");
  const extra = findings.length > MAX_REPORTED
    ? `, and ${String(findings.length - MAX_REPORTED)} more`
    : "";
  return {
    id: "types.floating-promises",
    category: "types",
    status: "fail",
    severity: "error",
    ...(findings[0] !== undefined ? { path: `${findings[0].file}:${String(findings[0].line)}` } : {}),
    message: `TypeScript TypeChecker found ${String(findings.length)} unhandled floating promise(s): ${sample}${extra}.`,
    remediation: "Await the promise, return it, attach .catch(), or mark intentional fire-and-forget with void.",
  };
}
