/**
 * Serialize a spec back to review-friendly YAML.
 *
 * The output is meant to be read in a pull request: stable key order, explicit
 * `allow: false` everywhere (never omitted), and `# risk: ...` comments above
 * anything the risk tables flagged. `probe` writes through this module.
 *
 * Implementation: task T1.
 */

import { NotImplementedError } from '../errors.js';
import type { NormalizedSpec, SpecInput } from './schema.js';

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

/** Render a spec to a YAML string. Pure: no filesystem access. */
export function stringifySpec(
  _spec: SpecInput | NormalizedSpec,
  _options: WriteSpecOptions = {},
): string {
  throw new NotImplementedError('stringifySpec', 'T1');
}

/**
 * Write a spec to `filePath`, creating parent directories as needed.
 *
 * @returns the bytes written.
 */
export function writeSpecFile(
  _filePath: string,
  _spec: SpecInput | NormalizedSpec,
  _options: WriteSpecOptions = {},
): number {
  throw new NotImplementedError('writeSpecFile', 'T1');
}

/** Drop the derived fields so a `NormalizedSpec` round-trips back to YAML cleanly. */
export function denormalizeSpec(_spec: NormalizedSpec): SpecInput {
  throw new NotImplementedError('denormalizeSpec', 'T1');
}
