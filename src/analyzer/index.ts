/**
 * Facade for zero-dependency TypeScript/JavaScript tokenization, structural
 * metrics, and local import-graph analysis.
 *
 * @packageDocumentation
 */

export { analyzeImportGraph, extractRelativeImports } from "./importGraph.js";
export type { ImportGraphResult } from "./importGraph.js";
export { tokenizeTs } from "./tokenizer.js";
export type { CommentSpan, Token, TokenizeResult, TokenKind } from "./tokenizer.js";
export { analyzeTsFile } from "./tsMetrics.js";
export type { AnalyzedFile } from "./tsMetrics.js";
