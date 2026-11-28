/**
 * Serialize a spec back to review-friendly YAML.
 *
 * The output is meant to be read in a pull request: stable key order, explicit
 * `allow: false` everywhere (never omitted), and `# risk: ...` comments above
 * anything the risk tables flagged. `probe` writes through this module.
 *
 * Hand-rolled line emitter rather than the `yaml` package's stringifier: the
 * shape is small and fixed, and this keeps full control over key order and
 * comment placement without fighting the library's AST for comment nodes.
 *
 * Implementation: task T1.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { SPEC_DEFAULTS } from './schema.js';
import type {
  Defaults,
  FlagInput,
  NormalizedSpec,
  OperationInput,
  PositionalInput,
  Spec,
  SpecInput,
} from './schema.js';

/** Key order enforced in emitted YAML, top level. */
export const SPEC_KEY_ORDER = [
  'version',
  'bin',
  'bin_path',
  'description',
  'defaults',
  'operations',
] as const;

/** Key order enforced per operation. */
export const OPERATION_KEY_ORDER = [
  'tool_name',
  'description',
  'argv',
  'allow',
  'risk',
  'confirm',
  'dry_run',
  'end_of_flags',
  'timeout_ms',
  'max_output_bytes',
  'cwd_jail',
  'flags',
  'positionals',
  'help_excerpt',
] as const;

/** Key order enforced per flag. */
export const FLAG_KEY_ORDER = [
  'name',
  'alias',
  'type',
  'arg_name',
  'joiner',
  'allow',
  'enum',
  'min',
  'max',
  'pattern',
  'repeatable',
  'risk',
  'description',
] as const;

/** Key order enforced per positional. */
export const POSITIONAL_KEY_ORDER = [
  'name',
  'type',
  'required',
  'variadic',
  'enum',
  'pattern',
  'description',
] as const;

export interface WriteSpecOptions {
  /** Header comment block placed at the top of the file. */
  header?: string;
  /** Emit `# risk: ...` comments above risky operations and flags. Default true. */
  riskComments?: boolean;
}

function isNormalizedSpec(spec: SpecInput | NormalizedSpec): spec is NormalizedSpec {
  return Array.isArray((spec as NormalizedSpec).operations);
}

/** A double-quoted YAML scalar. JSON escaping is a valid subset of YAML's. */
function scalar(value: string | number | boolean): string {
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

/** A flow-style sequence of string scalars, e.g. `["a", "b"]`. */
function flowArray(values: readonly string[]): string {
  return `[${values.map((v) => JSON.stringify(v)).join(', ')}]`;
}

function writeDefaults(lines: string[], defaults: Partial<Defaults> | undefined): void {
  const d = defaults ?? {};
  lines.push('defaults:');
  lines.push(`  timeout_ms: ${d.timeout_ms ?? SPEC_DEFAULTS.timeout_ms}`);
  lines.push(`  max_output_bytes: ${d.max_output_bytes ?? SPEC_DEFAULTS.max_output_bytes}`);
  lines.push(`  cwd_jail: ${flowArray(d.cwd_jail ?? SPEC_DEFAULTS.cwd_jail)}`);
  lines.push(`  env_passthrough: ${flowArray(d.env_passthrough ?? SPEC_DEFAULTS.env_passthrough)}`);
}

function writeFlag(lines: string[], flag: FlagInput, riskComments: boolean): void {
  if (riskComments && flag.risk?.length) {
    lines.push(`      # risk: ${flag.risk.join(', ')}`);
  }
  lines.push(`      - name: ${scalar(flag.name)}`);
  if (flag.alias !== undefined) lines.push(`        alias: ${scalar(flag.alias)}`);
  lines.push(`        type: ${scalar(flag.type)}`);
  if (flag.arg_name !== undefined) lines.push(`        arg_name: ${scalar(flag.arg_name)}`);
  lines.push(`        joiner: ${scalar(flag.joiner ?? 'separate')}`);
  lines.push(`        allow: ${scalar(flag.allow ?? false)}`);
  if (flag.enum !== undefined) lines.push(`        enum: ${flowArray(flag.enum)}`);
  if (flag.min !== undefined) lines.push(`        min: ${scalar(flag.min)}`);
  if (flag.max !== undefined) lines.push(`        max: ${scalar(flag.max)}`);
  if (flag.pattern !== undefined) lines.push(`        pattern: ${scalar(flag.pattern)}`);
  lines.push(`        repeatable: ${scalar(flag.repeatable ?? false)}`);
  lines.push(`        risk: ${flowArray(flag.risk ?? [])}`);
  if (flag.description !== undefined) lines.push(`        description: ${scalar(flag.description)}`);
}

function writePositional(lines: string[], positional: PositionalInput): void {
  lines.push(`      - name: ${scalar(positional.name)}`);
  lines.push(`        type: ${scalar(positional.type)}`);
  lines.push(`        required: ${scalar(positional.required ?? false)}`);
  lines.push(`        variadic: ${scalar(positional.variadic ?? false)}`);
  if (positional.enum !== undefined) lines.push(`        enum: ${flowArray(positional.enum)}`);
  if (positional.pattern !== undefined) lines.push(`        pattern: ${scalar(positional.pattern)}`);
  if (positional.description !== undefined) {
    lines.push(`        description: ${scalar(positional.description)}`);
  }
}

function writeOperation(
  lines: string[],
  id: string,
  op: OperationInput,
  riskComments: boolean,
): void {
  if (riskComments && op.risk?.length) {
    lines.push(`  # risk: ${op.risk.join(', ')}`);
  }
  lines.push(`  ${id}:`);
  if (op.tool_name !== undefined) lines.push(`    tool_name: ${scalar(op.tool_name)}`);
  if (op.description !== undefined) lines.push(`    description: ${scalar(op.description)}`);
  lines.push(`    argv: ${flowArray(op.argv)}`);
  lines.push(`    allow: ${scalar(op.allow ?? false)}`);
  lines.push(`    risk: ${flowArray(op.risk ?? [])}`);
  lines.push(`    confirm: ${scalar(op.confirm ?? false)}`);
  if (op.dry_run !== undefined) {
    lines.push('    dry_run:');
    lines.push(`      flag: ${scalar(op.dry_run.flag)}`);
    lines.push(`      mode: ${scalar(op.dry_run.mode ?? 'preview')}`);
  }
  lines.push(`    end_of_flags: ${scalar(op.end_of_flags ?? false)}`);
  if (op.timeout_ms !== undefined) lines.push(`    timeout_ms: ${scalar(op.timeout_ms)}`);
  if (op.max_output_bytes !== undefined) {
    lines.push(`    max_output_bytes: ${scalar(op.max_output_bytes)}`);
  }
  if (op.cwd_jail !== undefined) lines.push(`    cwd_jail: ${flowArray(op.cwd_jail)}`);

  const flags = op.flags ?? [];
  if (flags.length) {
    lines.push('    flags:');
    for (const flag of flags) writeFlag(lines, flag, riskComments);
  } else {
    lines.push('    flags: []');
  }

  const positionals = op.positionals ?? [];
  if (positionals.length) {
    lines.push('    positionals:');
    for (const positional of positionals) writePositional(lines, positional);
  } else {
    lines.push('    positionals: []');
  }

  if (op.help_excerpt !== undefined) lines.push(`    help_excerpt: ${scalar(op.help_excerpt)}`);
}

/** Render a spec to a YAML string. Pure: no filesystem access. */
export function stringifySpec(
  spec: SpecInput | NormalizedSpec,
  options: WriteSpecOptions = {},
): string {
  const input = isNormalizedSpec(spec) ? denormalizeSpec(spec) : spec;
  const riskComments = options.riskComments ?? true;
  const lines: string[] = [];

  if (options.header) {
    for (const line of options.header.split('\n')) lines.push(line ? `# ${line}` : '#');
    lines.push('');
  }

  lines.push(`version: ${input.version}`);
  lines.push(`bin: ${scalar(input.bin)}`);
  if (input.bin_path !== undefined) lines.push(`bin_path: ${scalar(input.bin_path)}`);
  if (input.description !== undefined) lines.push(`description: ${scalar(input.description)}`);
  writeDefaults(lines, input.defaults);

  const opEntries = Object.entries(input.operations ?? {});
  if (opEntries.length === 0) {
    lines.push('operations: {}');
  } else {
    lines.push('operations:');
    for (const [id, op] of opEntries) {
      writeOperation(lines, id, op, riskComments);
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Write a spec to `filePath`, creating parent directories as needed.
 *
 * @returns the bytes written.
 */
export function writeSpecFile(
  filePath: string,
  spec: SpecInput | NormalizedSpec,
  options: WriteSpecOptions = {},
): number {
  const text = stringifySpec(spec, options);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, text, 'utf8');
  return Buffer.byteLength(text, 'utf8');
}

/** Drop the derived fields so a `NormalizedSpec` round-trips back to YAML cleanly. */
export function denormalizeSpec(spec: NormalizedSpec): SpecInput {
  const operations: Record<string, OperationInput> = {};
  for (const op of spec.operations) {
    const { id: _id, limits: _limits, yamlPath: _yamlPath, flags, positionals, ...rest } = op;
    operations[op.id] = {
      ...rest,
      flags: flags.map(({ argKey: _argKey, ...flag }) => flag),
      positionals: positionals.map(({ argKey: _argKey, ...positional }) => positional),
    } satisfies OperationInput;
  }
  const { operations: _ops, byToolName: _byToolName, specPath: _specPath, ...rest } =
    spec as NormalizedSpec & Partial<Spec>;
  return { ...rest, operations } satisfies SpecInput;
}
