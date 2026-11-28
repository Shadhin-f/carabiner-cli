/**
 * Emit a Claude Code skill folder from the spec.
 *
 * The generated SKILL.md tells an agent two things: the tools it may call, and
 * - just as important - the notable operations that are denied, so it stops
 * retrying them and burning turns.
 *
 * Implementation: task T6.
 */

import { NotImplementedError } from '../errors.js';
import type { NormalizedSpec } from '../spec/schema.js';

/** Skill folders live under this prefix, relative to `--out`. */
export const SKILL_DIR_PREFIX = '.claude/skills';
export const SKILL_FILENAME = 'SKILL.md';

/** Cap on the denied-operations list; a 400-entry list is noise, not guidance. */
export const MAX_DENIED_LISTED = 20;

export interface EmitSkillOptions {
  spec: NormalizedSpec;
  /** Skill id. Defaults to the spec's `bin`. */
  name?: string;
  /** Output root. Defaults to cwd. */
  outDir?: string;
  /** Spec path written into the generated .mcp.json snippet, forward-slashed. */
  specPath?: string;
}

export interface EmitResult {
  /** Absolute paths written. Empty when rendering to stdout. */
  readonly files: readonly string[];
  /** The rendered content, so `--stdout` and the writer share one code path. */
  readonly content: string;
}

/** Render SKILL.md without touching the filesystem. */
export function renderSkill(_options: EmitSkillOptions): string {
  throw new NotImplementedError('renderSkill', 'T6');
}

/**
 * Write `<outDir>/.claude/skills/<name>/SKILL.md`.
 *
 * @throws CarabinerError (exit `NO_ALLOWED_OPS`) when the spec allows nothing.
 */
export function emitSkill(_options: EmitSkillOptions): EmitResult {
  throw new NotImplementedError('emitSkill', 'T6');
}
