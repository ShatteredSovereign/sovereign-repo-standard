/**
 * Fail-closed CLI flag allowlists. Unknown flags, missing values, extra
 * positionals, and trailing arguments after `--help` / `--version` are usage
 * errors and must never be ignored.
 *
 * @packageDocumentation
 */

/** Parsed CLI argument bag. */
export interface ParsedCliArgs {
  readonly flags: Set<string>;
  readonly values: Map<string, string>;
  readonly positionals: string[];
  readonly help: boolean;
  readonly error?: string;
}

/** Allowlist and positional budget for one CLI command. */
export interface CliFlagSpec {
  readonly command: string;
  readonly allowedFlags: ReadonlySet<string>;
  readonly valueFlags: ReadonlySet<string>;
  readonly maxPositionals: number;
}

const HELP_FLAGS = new Set(["--help", "-h"]);

/**
 * Parse `args` against `spec`. Unknown flags and extra positionals fail closed.
 */
export function parseCliArgs(args: readonly string[], spec: CliFlagSpec): ParsedCliArgs {
  if (requestsHelp(args)) return parseHelpArgs(args);
  const parsed = collectArgs(args, spec);
  if (parsed.error !== undefined) return parsed;
  return enforcePositionalBudget(parsed, spec);
}

/** Return true when argv is only `--help`/`-h` tokens, or empty of extras. */
export function trailingMetaError(flag: "--help" | "--version", rest: readonly string[]): string | null {
  if (rest.length === 0) return null;
  return `Unexpected argument after ${flag}: ${String(rest[0])}`;
}

function requestsHelp(args: readonly string[]): boolean {
  return args.some((arg) => HELP_FLAGS.has(arg));
}

function parseHelpArgs(args: readonly string[]): ParsedCliArgs {
  const extras = args.filter((arg) => !HELP_FLAGS.has(arg));
  if (extras.length > 0) {
    return emptyParsed(`Unexpected argument after --help: ${String(extras[0])}`);
  }
  return { flags: new Set(["--help"]), values: new Map(), positionals: [], help: true };
}

function collectArgs(args: readonly string[], spec: CliFlagSpec): ParsedCliArgs {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const step = consumeArg(args, i, spec, { flags, values, positionals });
    if (step.error !== undefined) return { flags, values, positionals, help: false, error: step.error };
    i = step.nextIndex - 1;
  }
  return { flags, values, positionals, help: false };
}

function consumeArg(
  args: readonly string[],
  idx: number,
  spec: CliFlagSpec,
  acc: { readonly flags: Set<string>; readonly values: Map<string, string>; readonly positionals: string[] },
): { readonly nextIndex: number; readonly error?: string } {
  const arg = args[idx] ?? "";
  if (spec.valueFlags.has(arg)) {
    if (!spec.allowedFlags.has(arg)) {
      return { nextIndex: idx + 1, error: `Unknown option for ${spec.command}: ${arg}` };
    }
    return consumeValueFlag(args, idx, arg, acc.values);
  }
  if (arg.startsWith("-")) return consumeBooleanFlag(arg, idx, spec, acc.flags);
  acc.positionals.push(arg);
  return { nextIndex: idx + 1 };
}

function consumeValueFlag(
  args: readonly string[],
  idx: number,
  flag: string,
  values: Map<string, string>,
): { readonly nextIndex: number; readonly error?: string } {
  const next = args[idx + 1];
  if (next === undefined || next.startsWith("--")) {
    return { nextIndex: idx + 1, error: `Missing value for ${flag}` };
  }
  values.set(flag, next);
  return { nextIndex: idx + 2 };
}

function consumeBooleanFlag(
  arg: string,
  idx: number,
  spec: CliFlagSpec,
  flags: Set<string>,
): { readonly nextIndex: number; readonly error?: string } {
  if (!spec.allowedFlags.has(arg)) {
    return { nextIndex: idx + 1, error: `Unknown option for ${spec.command}: ${arg}` };
  }
  flags.add(arg);
  return { nextIndex: idx + 1 };
}

function enforcePositionalBudget(parsed: ParsedCliArgs, spec: CliFlagSpec): ParsedCliArgs {
  if (parsed.positionals.length <= spec.maxPositionals) return parsed;
  return {
    ...parsed,
    error: `Unexpected argument for ${spec.command}: ${String(parsed.positionals[spec.maxPositionals])}`,
  };
}

function emptyParsed(error: string): ParsedCliArgs {
  return { flags: new Set(), values: new Map(), positionals: [], help: false, error };
}
