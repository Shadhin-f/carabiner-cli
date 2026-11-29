/**
 * Pure `--help` text parser. No I/O, no spawning - just text in, structure out,
 * which makes it the easiest module in the project to test against fixtures.
 *
 * Implementation: task T3.
 */

import type { FlagType, Joiner, PositionalType } from '../spec/schema.js';

/** Strips ANSI escape sequences a colorized `--help` might still emit. */
const ANSI_RE = /\x1B\[[0-9;]*[a-zA-Z]/g;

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
  /^\s{1,8}(?:(-[A-Za-z0-9]), )?(--[a-z0-9][\w-]*)(?:(?:([ =]))([<[]?[A-Za-z_][\w.|-]*[>\]]?))?\s{2,}(.*)$/;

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

type Section = 'commands' | 'options' | undefined;

/** Parse one help document. Always returns a value; unknown sections are ignored. */
export function parseHelp(text: string): ParsedHelp {
  const clean = text.replace(ANSI_RE, '');
  const lines = clean.split(/\r?\n/);

  let usage: string | undefined;
  const subcommands: ParsedSubcommand[] = [];
  const flags: ParsedFlag[] = [];
  let section: Section;

  for (const line of lines) {
    if (usage === undefined && /^\s*usage:/i.test(line)) {
      usage = line.trim();
      continue;
    }

    const headingMatch = SECTION_HEADING_RE.exec(line.trim());
    if (headingMatch) {
      section = /command/i.test(headingMatch[1]!) ? 'commands' : 'options';
      continue;
    }

    if (line.trim() === '') continue;

    if (section === 'commands') {
      const match = SUBCOMMAND_LINE_RE.exec(line);
      if (match && !line.trim().startsWith('-')) {
        subcommands.push({ name: match[1]!, summary: match[2]!.trim() });
      }
      continue;
    }

    if (section === 'options') {
      const match = FLAG_LINE_RE.exec(line);
      if (match) {
        const [, alias, name, joinerChar, metavar, description] = match;
        flags.push({
          name: name!,
          ...(alias !== undefined ? { alias } : {}),
          type: inferFlagType(metavar),
          ...(metavar !== undefined ? { arg_name: metavar } : {}),
          joiner: joinerChar === '=' ? 'equals' : 'separate',
          ...(description ? { description: description.trim() } : {}),
        });
      }
      continue;
    }
  }

  const positionals = usage ? parseUsagePositionals(usage) : [];

  return { ...(usage !== undefined ? { usage } : {}), subcommands, flags, positionals };
}

/**
 * Infer a flag's type from its metavar:
 *   absent -> boolean, `<file|path|dir>` -> path, `<n|num|count|int>` -> integer,
 *   `<a|b|c>` -> enum, anything else -> string.
 */
export function inferFlagType(metavar: string | undefined): FlagType {
  if (metavar === undefined) return 'boolean';
  const inner = metavar.replace(/^[<[]/, '').replace(/[>\]]$/, '');
  if (inner.includes('|')) return 'enum';
  if (/^(file|filepath|path|dir|directory)$/i.test(inner)) return 'path';
  if (/^(n|num|number|count|int|integer)$/i.test(inner)) return 'integer';
  return 'string';
}

/** Enum members from a pipe-separated metavar like `<json|text>`. */
export function parseEnumMetavar(metavar: string): string[] | undefined {
  const inner = metavar.replace(/^[<[]/, '').replace(/[>\]]$/, '');
  if (!inner.includes('|')) return undefined;
  const members = inner.split('|').map((m) => m.trim()).filter(Boolean);
  return members.length > 0 ? members : undefined;
}

/** Infer a positional's type from its bracketed name, mirroring `inferFlagType`. */
function inferPositionalType(name: string): PositionalType {
  if (/^(file|filepath|path|dir|directory)s?$/i.test(name)) return 'path';
  if (/^(n|num|number|count|int|integer)$/i.test(name)) return 'integer';
  return 'string';
}

/** Positionals from a usage line: `<required>`, `[optional]`, `[paths...]`. */
export function parseUsagePositionals(usage: string): ParsedPositional[] {
  const positionals: ParsedPositional[] = [];
  const re = /<([A-Za-z_][\w-]*)>(\.\.\.)?|\[<?([A-Za-z_][\w-]*)>?(\.\.\.)?\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(usage)) !== null) {
    const [, requiredName, requiredVariadic, optionalName, optionalVariadic] = match;
    if (requiredName !== undefined) {
      positionals.push({
        name: requiredName,
        type: inferPositionalType(requiredName),
        required: true,
        variadic: Boolean(requiredVariadic),
      });
    } else if (optionalName !== undefined) {
      positionals.push({
        name: optionalName,
        type: inferPositionalType(optionalName),
        required: false,
        variadic: Boolean(optionalVariadic),
      });
    }
  }
  return positionals;
}
