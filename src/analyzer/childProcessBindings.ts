/**
 * Resolve local names bound to Node `child_process` exports, including import
 * aliases, namespace imports, `require` destructuring, and simple rebinding.
 *
 * @packageDocumentation
 */

import { matchBackward, matchForward } from "./tokenWalk.js";
import type { Token } from "./tokenizer.js";

const CHILD_PROCESS_MODULES = new Set(['"child_process"', "'child_process'", '"node:child_process"', "'node:child_process'"]);
const ASSIGN_OPS = new Set(["="]);

/** Local bindings: named function aliases map to the original export name. */
export interface ChildProcessBindings {
  readonly named: Map<string, string>;
  readonly namespaces: Set<string>;
  readonly requireFactories: Set<string>;
}

/** collectChildProcessBindings (FM-010 / FM-014 scanner helper). */
export function collectChildProcessBindings(tokens: readonly Token[]): ChildProcessBindings {
  const b: ChildProcessBindings = { named: new Map(), namespaces: new Set(), requireFactories: new Set() };
  collectRequireFactories(tokens, b.requireFactories);
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isChildProcessModule(tokens[i])) continue;
    bindModuleReference(tokens, i, b);
  }
  propagateAliases(tokens, b);
  return b;
}

function isRequireLikeCallee(tokens: readonly Token[], i: number, b: ChildProcessBindings): boolean {
  const tok = tokens[i];
  if (tok?.kind !== "ident") return false;
  return tok.value === "require" || /require$/i.test(tok.value) || b.requireFactories.has(tok.value);
}

/** Names bound to `createRequire(...)`, which return a `require`-compatible function. */
function collectRequireFactories(tokens: readonly Token[], factories: Set<string>): void {
  for (let i = 2; i < tokens.length; i += 1) {
    if (tokens[i]?.value !== "createRequire" || tokens[i + 1]?.value !== "(") continue;
    if (tokens[i - 1]?.value === "=" && tokens[i - 2]?.kind === "ident") factories.add(tokens[i - 2]?.value ?? "");
  }
}

function bindModuleReference(tokens: readonly Token[], modIdx: number, b: ChildProcessBindings): void {
  const before = tokens[modIdx - 1]?.value;
  if (before === "from") bindImportClause(tokens, modIdx - 2, b);
  else if (before === "(" && isRequireLikeCallee(tokens, modIdx - 2, b)) bindRequireTarget(tokens, modIdx - 3, b);
  else if (before === "(" && tokens[modIdx - 2]?.value === "import") bindRequireTarget(tokens, modIdx - 4, b);
}

function bindImportClause(tokens: readonly Token[], endIdx: number, b: ChildProcessBindings): void {
  let start = endIdx;
  while (start >= 0 && tokens[start]?.value !== "import") start -= 1;
  if (start < 0) return;
  let i = start + 1;
  if (tokens[i]?.value === "type") i += 1;
  i = bindDefaultImport(tokens, i, b);
  if (tokens[i]?.value === "*") b.namespaces.add(tokens[i + 2]?.value ?? "");
  if (tokens[i]?.value === "{") bindNamedList(tokens, i, b.named);
}

function bindDefaultImport(tokens: readonly Token[], i: number, b: ChildProcessBindings): number {
  if (tokens[i]?.kind !== "ident") return i;
  b.namespaces.add(tokens[i]?.value ?? "");
  return tokens[i + 1]?.value === "," ? i + 2 : i + 1;
}

function bindRequireTarget(tokens: readonly Token[], eqIdx: number, b: ChildProcessBindings): void {
  if (!ASSIGN_OPS.has(tokens[eqIdx]?.value ?? "")) return;
  const lhs = tokens[eqIdx - 1];
  if (lhs?.value === "}") {
    const open = matchBackward(tokens, eqIdx - 1, "{", "}");
    if (open >= 0) bindNamedList(tokens, open, b.named);
    return;
  }
  if (lhs?.kind === "ident") b.namespaces.add(lhs.value);
}

function bindNamedList(tokens: readonly Token[], openIdx: number, named: Map<string, string>): void {
  const close = matchForward(tokens, openIdx, "{", "}");
  if (close < 0) return;
  for (let i = openIdx + 1; i < close; i += 1) {
    if (isEntryStart(tokens, i, openIdx)) bindNamedEntry(tokens, i, named);
  }
}


function isEntryStart(tokens: readonly Token[], i: number, openIdx: number): boolean {
  return i === openIdx + 1 || tokens[i - 1]?.value === ",";
}

function bindNamedEntry(tokens: readonly Token[], i: number, named: Map<string, string>): void {
  const orig = tokens[i];
  if (orig?.kind !== "ident" || orig.value === "type") return;
  const sep = tokens[i + 1]?.value;
  const aliased = (sep === "as" || sep === ":") && tokens[i + 2]?.kind === "ident";
  named.set(aliased ? (tokens[i + 2]?.value ?? "") : orig.value, orig.value);
}

function propagateAliases(tokens: readonly Token[], b: ChildProcessBindings): void {
  for (let pass = 0; pass < 3; pass += 1) {
    for (let i = 1; i < tokens.length; i += 1) {
      if (tokens[i]?.value === "=" && tokens[i - 1]?.kind === "ident" && isDeclarationEquals(tokens, i - 1)) {
        bindAlias(tokens, i, b);
      }
    }
  }
}

function isDeclarationEquals(tokens: readonly Token[], lhsIdx: number): boolean {
  const kw = tokens[lhsIdx - 1]?.value;
  return kw === "const" || kw === "let" || kw === "var";
}

function bindAlias(tokens: readonly Token[], eqIdx: number, b: ChildProcessBindings): void {
  const local = tokens[eqIdx - 1]?.value ?? "";
  const rhs = tokens[eqIdx + 1];
  if (rhs?.kind !== "ident") return;
  if (isNamespaceCopy(tokens, eqIdx, b)) {
    b.namespaces.add(local);
    return;
  }
  const target = aliasTarget(tokens, eqIdx + 1, b) ?? promisifiedTarget(tokens, eqIdx + 1, b) ?? boundTarget(tokens, eqIdx + 1, b);
  if (target !== null) b.named.set(local, target);
}

function isNamespaceCopy(tokens: readonly Token[], eqIdx: number, b: ChildProcessBindings): boolean {
  const rhs = tokens[eqIdx + 1];
  if (rhs === undefined || !b.namespaces.has(rhs.value)) return false;
  const next = tokens[eqIdx + 2];
  if (next === undefined || next.value === ";") return true;
  return next.line !== rhs.line;
}

/** `const run = promisify(exec)` / `promisify(cp.exec)` / `util.promisify(exec)`. */
function promisifiedTarget(tokens: readonly Token[], rhsIdx: number, b: ChildProcessBindings): string | null {
  let i = rhsIdx;
  if (tokens[i]?.value !== "promisify") {
    if (tokens[i + 1]?.value !== "." || tokens[i + 2]?.value !== "promisify") return null;
    i += 2;
  }
  if (tokens[i + 1]?.value !== "(") return null;
  return aliasTarget(tokens, i + 2, b);
}

function aliasTarget(tokens: readonly Token[], rhsIdx: number, b: ChildProcessBindings): string | null {
  const rhs = tokens[rhsIdx];
  if (rhs?.kind !== "ident") return null;
  const dot = tokens[rhsIdx + 1]?.value;
  if (dot === "." || dot === "?.") return namespaceMember(tokens, rhsIdx, b);
  if (dot === "(") return null;
  return b.named.get(rhs.value) ?? null;
}

/** `const run = execSync.bind(null)` / `cp.execSync.bind(null)`. */
function boundTarget(tokens: readonly Token[], rhsIdx: number, b: ChildProcessBindings): string | null {
  const target = aliasTarget(tokens, rhsIdx, b) ?? directNamed(tokens, rhsIdx, b);
  if (target === null) return null;
  const after = indexAfterCallee(tokens, rhsIdx);
  if (tokens[after]?.value !== "." || tokens[after + 1]?.value !== "bind") return null;
  return target;
}

function directNamed(tokens: readonly Token[], rhsIdx: number, b: ChildProcessBindings): string | null {
  const rhs = tokens[rhsIdx];
  if (rhs?.kind !== "ident") return null;
  return b.named.get(rhs.value) ?? null;
}

function indexAfterCallee(tokens: readonly Token[], rhsIdx: number): number {
  const dot = tokens[rhsIdx + 1]?.value;
  if (dot !== "." && dot !== "?.") return rhsIdx + 1;
  const next = tokens[rhsIdx + 3]?.value;
  if (next === "." || next === "?.") return rhsIdx + 3;
  return rhsIdx + 1;
}

function namespaceMember(tokens: readonly Token[], rhsIdx: number, b: ChildProcessBindings): string | null {
  if (!b.namespaces.has(tokens[rhsIdx]?.value ?? "")) return null;
  return tokens[rhsIdx + 2]?.value ?? null;
}




/** True when a string token names the Node child_process module. */
export function isChildProcessModule(tok: Token | undefined): boolean {
  return tok?.kind === "string" && CHILD_PROCESS_MODULES.has(tok.value);
}
