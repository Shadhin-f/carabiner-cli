/**
 * Pure `--help` text parser. No I/O, no spawning - just text in, structure out,
 * which makes it the easiest module in the project to test against fixtures.
 *
 * Implementation: task T3.
 */

import { NotImplementedError } from '../errors.js';
import type { FlagType, Joiner, PositionalType } from '../spec/schema.js';

/** Section headings that introduce subcommands or options. */
export const SECTION_HEADING_RE =
  /^(commands|subcommands|available commands|options|flags|global (options|flags)):?\s*$/i;

/**
 * A flag line: optional short alias, long name, optional metavar, then at least
 * two spaces before the description.
 *
 *   `  -n, --max-count <n>    limit the number of commits`
 */
export const FLAG_LINE_RE =
  /^\s{1,8}(?:(-[A-Za-z0-9]), )?(--[a-z0-9][\w-]*)(?:(?:([ =]))([<[]?[A-Za-z_][\w.-]*[>\]]?))?\s{2,}(.*)$/;

/** A two-column `name  summary` row inside a commands section. */
export const SUBCOMMAND_LINE_RE = /^\s{1,8}([a-z][a-z0-9:_-]*)\s{2,}(\S.*)$/;

/** Tokens we refuse to follow as subcommands. */
export const SAFE_SUBCOMMAND_RE = /^[a-z][a-z0-9:_-]*$/;

export interface ParsedSubcommand {
  readonly name: string;
  readonly summary: string;
}

export interface ParsedFlag {
  /** Long form including dashes. */
  readonly name: string;
  readonly alias?: string;
  readonly type: FlagType;
  /** Raw metavar text as printed, e.g. `<n>`. */
  readonly arg_name?: string;
  readonly joiner: Joiner;
  readonly description?: string;
}

export interface ParsedPositional {
  readonly name: string;
  readonly type: PositionalType;
  readonly required: boolean;
  readonly variadic: boolean;
}

export interface ParsedHelp {
  /** First `usage:` line, trimmed. */
  readonly usage?: string;
  readonly subcommands: readonly ParsedSubcommand[];
  readonly flags: readonly ParsedFlag[];
  /** Derived from the usage line, since help text rarely lists these explicitly. */
  readonly positionals: readonly ParsedPositional[];
}

/** Parse one help document. Always returns a value; unknown sections are ignored. */
export function parseHelp(_text: string): ParsedHelp {
  throw new NotImplementedError('parseHelp', 'T3');
}

/**
 * Infer a flag's type from its metavar:
 *   absent -> boolean, `<file|path|dir>` -> path, `<n|num|count|int>` -> integer,
 *   `<a|b|c>` -> enum, anything else -> string.
 */
export function inferFlagType(_metavar: string | undefined): FlagType {
  throw new NotImplementedError('inferFlagType', 'T3');
}

/** Enum members from a pipe-separated metavar like `<json|text>`. */
export function parseEnumMetavar(_metavar: string): string[] | undefined {
  throw new NotImplementedError('parseEnumMetavar', 'T3');
}

/** Positionals from a usage line: `<required>`, `[optional]`, `[paths...]`. */
export function parseUsagePositionals(_usage: string): ParsedPositional[] {
  throw new NotImplementedError('parseUsagePositionals', 'T3');
}
