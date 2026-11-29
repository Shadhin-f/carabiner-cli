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

import { ArgvError } from '../errors.js';
import type { NormalizedFlag, NormalizedOperation } from '../spec/schema.js';

/** Values an agent may send for a single argument. */
export type ArgValue = string | number | boolean | readonly string[] | readonly number[];

/** The typed args object received from an MCP tool call, post zod validation. */
export type ToolArgs = Record<string, ArgValue | undefined>;

export interface BuildArgvOptions {
  /**
   * Pre-resolved absolute paths for `path`-typed args, keyed by arg key.
   * Repeatable flags and variadic positionals carry one resolved path per
   * element, in order. The MCP server runs values through `jail.ts` before
   * calling this, so the jail cannot be bypassed by calling `buildArgv`
   * directly with raw input.
   */
  resolvedPaths?: Readonly<Record<string, string | readonly string[]>>;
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
  op: NormalizedOperation,
  args: ToolArgs,
  options: BuildArgvOptions = {},
): string[] {
  const declaredKeys = new Set<string>([
    ...op.flags.map((f) => f.argKey),
    ...op.positionals.map((p) => p.argKey),
  ]);

  for (const key of Object.keys(args)) {
    if (args[key] === undefined) continue;
    if (!declaredKeys.has(key)) {
      throw new ArgvError(`"${key}" is not a declared argument of operation "${op.id}"`, {
        argKey: key,
        fix: `Only pass keys declared under operations.${op.id} (flags or positionals).`,
      });
    }
  }

  const tokens: string[] = [...op.argv];

  for (const flag of op.flags) {
    const raw = args[flag.argKey];
    if (raw === undefined) continue;
    if (!flag.allow) {
      throw new ArgvError(`flag "${flag.name}" is not allowed on operation "${op.id}"`, {
        argKey: flag.argKey,
        fix: `Set \`allow: true\` on operations.${op.id}.flags (${flag.name}) in carabiner.yaml.`,
      });
    }
    const value = flag.type === 'path' ? resolvePathValue(flag, raw, options.resolvedPaths) : raw;
    tokens.push(...flagTokens(flag, value));
  }

  if (op.dry_run && options.dryRun) {
    tokens.push(op.dry_run.flag);
  }

  const positionalTokens: string[] = [];
  for (const positional of op.positionals) {
    const raw = args[positional.argKey];
    if (raw === undefined) {
      if (positional.required) {
        throw new ArgvError(`positional "${positional.name}" is required on operation "${op.id}"`, {
          argKey: positional.argKey,
          fix: `Pass "${positional.argKey}" when calling operation "${op.id}".`,
        });
      }
      continue;
    }
    if (positional.variadic) {
      const values = Array.isArray(raw) ? raw : [raw];
      values.forEach((item, index) => {
        positionalTokens.push(
          resolveArgValue(positional.name, positional.argKey, positional.type, item, options.resolvedPaths, index),
        );
      });
    } else {
      positionalTokens.push(
        resolveArgValue(positional.name, positional.argKey, positional.type, raw, options.resolvedPaths),
      );
    }
  }

  if (positionalTokens.length > 0) {
    if (op.end_of_flags) tokens.push('--');
    tokens.push(...positionalTokens);
  }

  return tokens;
}

/** Swap a path-typed flag's raw value(s) for their jail-resolved absolute form. */
function resolvePathValue(
  flag: NormalizedFlag,
  raw: ArgValue,
  resolvedPaths?: Readonly<Record<string, string | readonly string[]>>,
): ArgValue {
  const resolved = resolvedPaths?.[flag.argKey];
  if (resolved === undefined) {
    throw new ArgvError(`"${flag.argKey}" (${flag.name}) is a path-typed argument but was not jail-resolved`, {
      argKey: flag.argKey,
      fix: 'Resolve path-typed args through runtime/jail.ts before calling buildArgv.',
    });
  }
  if (flag.repeatable && Array.isArray(raw)) {
    if (!Array.isArray(resolved) || resolved.length !== raw.length) {
      throw new ArgvError(
        `"${flag.argKey}" (${flag.name}) has ${raw.length} value(s) but ${Array.isArray(resolved) ? resolved.length : 1} jail-resolved path(s)`,
        { argKey: flag.argKey },
      );
    }
    return [...resolved];
  }
  if (Array.isArray(resolved)) {
    return resolved[0] as string;
  }
  return resolved;
}

/** Validate and stringify a single scalar value for a flag or positional. */
function resolveArgValue(
  name: string,
  argKey: string,
  type: 'boolean' | 'string' | 'integer' | 'enum' | 'path',
  value: ArgValue,
  resolvedPaths?: Readonly<Record<string, string | readonly string[]>>,
  index?: number,
): string {
  if (type === 'path') {
    const resolved = resolvedPaths?.[argKey];
    if (resolved === undefined) {
      throw new ArgvError(`"${argKey}" (${name}) is a path-typed argument but was not jail-resolved`, {
        argKey,
        fix: 'Resolve path-typed args through runtime/jail.ts before calling buildArgv.',
      });
    }
    if (typeof resolved === 'string') {
      return resolved;
    }
    const picked = index === undefined ? resolved[0] : resolved[index];
    if (picked === undefined) {
      throw new ArgvError(`"${argKey}" (${name}) is missing a jail-resolved path at index ${index}`, { argKey });
    }
    return picked;
  }
  if (typeof value === 'boolean') {
    throw new ArgvError(`"${argKey}" (${name}) does not accept a boolean value`, { argKey });
  }
  if (Array.isArray(value)) {
    throw new ArgvError(`"${argKey}" (${name}) does not accept multiple values`, { argKey });
  }
  return String(value);
}

/**
 * Tokens for one flag: `[]` when absent, `['--oneline']` for booleans,
 * `['--max-count', '20']` or `['--max-count=20']` per joiner, and repeated
 * tokens for `repeatable` flags.
 */
export function flagTokens(flag: NormalizedFlag, value: ArgValue): string[] {
  if (flag.type === 'boolean') {
    if (value !== true) return [];
    return [flag.name];
  }

  const values = flag.repeatable
    ? Array.isArray(value)
      ? value
      : [value]
    : [value as string | number];

  if (!flag.repeatable && values.length > 1) {
    throw new ArgvError(`flag "${flag.name}" does not accept multiple values`);
  }

  const tokens: string[] = [];
  for (const single of values) {
    validateFlagValue(flag, single);
    const text = String(single);
    if (flag.joiner === 'equals') {
      tokens.push(`${flag.name}=${text}`);
    } else {
      tokens.push(flag.name, text);
    }
  }
  return tokens;
}

/** Enforce enum/min/max/pattern bounds declared on the flag. */
function validateFlagValue(flag: NormalizedFlag, value: string | number): void {
  if (flag.type === 'integer') {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(n)) {
      throw new ArgvError(`flag "${flag.name}" requires an integer value, got ${JSON.stringify(value)}`);
    }
    if (flag.min !== undefined && n < flag.min) {
      throw new ArgvError(`flag "${flag.name}" value ${n} is below the minimum of ${flag.min}`);
    }
    if (flag.max !== undefined && n > flag.max) {
      throw new ArgvError(`flag "${flag.name}" value ${n} is above the maximum of ${flag.max}`);
    }
    return;
  }
  if (flag.type === 'enum') {
    if (!flag.enum?.includes(String(value))) {
      throw new ArgvError(
        `flag "${flag.name}" value ${JSON.stringify(value)} is not one of: ${flag.enum?.join(', ')}`,
      );
    }
    return;
  }
  if (flag.type === 'string' && flag.pattern !== undefined) {
    if (!new RegExp(flag.pattern).test(String(value))) {
      throw new ArgvError(`flag "${flag.name}" value ${JSON.stringify(value)} does not match the required pattern`);
    }
  }
}

/** Shell metacharacters. We never invoke a shell; `doctor` flags specs that assume one. */
export const SHELL_METACHAR_RE = /[;&|`$><\n\r]|\$\(/;

/** True when a literal token was authored as if a shell would interpret it. */
export function hasShellMetachar(token: string): boolean {
  return SHELL_METACHAR_RE.test(token);
}
