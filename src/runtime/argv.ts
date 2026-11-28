/**
 * Map a typed args object to an argv token array.
 *
 * The enforcement rules, in order:
 *   - an arg key not declared on the operation is refused (no pass-through),
 *   - a flag with `allow: false` is refused even if declared,
 *   - every emitted token is either a literal from the spec or a validated value,
 *   - `--` is inserted before positionals when `end_of_flags` is set.
 *
 * Nothing here ever builds a command string; the result is handed straight to
 * `spawn` as an array.
 *
 * Implementation: task T2.
 */

import { NotImplementedError } from '../errors.js';
import type { NormalizedOperation } from '../spec/schema.js';

/** Values an agent may send for a single argument. */
export type ArgValue = string | number | boolean | readonly string[] | readonly number[];

/** The typed args object received from an MCP tool call, post zod validation. */
export type ToolArgs = Record<string, ArgValue | undefined>;

export interface BuildArgvOptions {
  /**
   * Pre-resolved absolute paths for `path`-typed args, keyed by arg key.
   * The MCP server runs values through `jail.ts` before calling this, so the
   * jail cannot be bypassed by calling `buildArgv` directly with raw input.
   */
  resolvedPaths?: Readonly<Record<string, string>>;
  /** Append the operation's dry-run flag (confirm gating / `mode: required`). */
  dryRun?: boolean;
}

/**
 * Build the argv tokens that follow the binary itself.
 *
 * @returns `[...op.argv, ...flagTokens, ...('--')?, ...positionalTokens]`
 * @throws ArgvError on undeclared keys, denied flags or out-of-bounds values.
 */
export function buildArgv(
  _op: NormalizedOperation,
  _args: ToolArgs,
  _options: BuildArgvOptions = {},
): string[] {
  throw new NotImplementedError('buildArgv', 'T2');
}

/**
 * Tokens for one flag: `[]` when absent, `['--oneline']` for booleans,
 * `['--max-count', '20']` or `['--max-count=20']` per joiner, and repeated
 * tokens for `repeatable` flags.
 */
export function flagTokens(
  _flag: NormalizedOperation['flags'][number],
  _value: ArgValue,
): string[] {
  throw new NotImplementedError('flagTokens', 'T2');
}

/** Shell metacharacters. We never invoke a shell; `doctor` flags specs that assume one. */
export const SHELL_METACHAR_RE = /[;&|`$><\n\r]|\$\(/;

/** True when a literal token was authored as if a shell would interpret it. */
export function hasShellMetachar(token: string): boolean {
  return SHELL_METACHAR_RE.test(token);
}
