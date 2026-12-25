/**
 * Facade for all deterministic repository check suites.
 *
 * @packageDocumentation
 */

export { runArchitectureChecks } from "./architecture.js";
export { runCliAndReproChecks } from "./cliAndRepro.js";
export { runDesignChecks } from "./design.js";
export { runDocsChecks } from "./docs.js";
export { runFailureModeChecks } from "./failureModes.js";
export { runGitHubChecks } from "./github.js";
export { runHygieneChecks } from "./hygiene.js";
export { extractRepoSlug, runPackageJsonChecks } from "./packageJson.js";
export { runSecurityChecks } from "./security.js";
export { runVerificationChecks } from "./verification.js";
export { runQualityWaveChecks } from "./qualityWave.js";
export { runWorkflowChecks } from "./workflows.js";
export { runSourceSinkChecks } from "./sourceSinks.js";
export { runPackageExportsCheck } from "./packageExports.js";
export { runTsTypeAwareChecks } from "./tsTypeAware.js";
