/**
 * Zero-dependency TypeScript/JavaScript structural, design, and security analyzer.
 *
 * @packageDocumentation
 */

export { measureFunctionBody } from "./bodyComplexity.js";
export { analyzeDesignFile } from "./designScan.js";
export type { ApiLeakageIssue, DesignFileSummary, PassthroughWrapper } from "./designScan.js";
export { findFailOpenCatches } from "./failOpenScan.js";
export type { FailureModeHit } from "./failOpenScan.js";
export { findUnsafeGitLsFiles } from "./gitScopeScan.js";
export { findExplicitAny, findProcessExitCalls, findSwallowedCatches } from "./hygieneScan.js";
export { analyzeImportGraph, extractRelativeImports } from "./importGraph.js";
export type { ImportGraphResult } from "./importGraph.js";
export { normalizeForInjectionScan, scanPromptInjectionText } from "./promptInjection.js";
export type { PromptInjectionScanResult } from "./promptInjection.js";
export { scanInvisibleUnicode, scanRepoSecurity, scanSourceSabotage, scanUntrustedText } from "./securityScan.js";
export type { InvisibleUnicodeResult, SabotageScanOptions } from "./securityScan.js";
export { tokenizeTs } from "./tokenizer.js";
export type { CommentSpan, Token, TokenizeResult, TokenKind } from "./tokenizer.js";
export { analyzeTsFile } from "./tsMetrics.js";
export type { AnalyzedFile } from "./tsMetrics.js";
