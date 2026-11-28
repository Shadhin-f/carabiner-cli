/**
 * Capped breadth-first walk of a CLI's subcommand tree, producing a
 * default-deny spec.
 *
 * Caps exist because `--help` trees are untrusted input: a CLI that prints its
 * own name as a subcommand, or aliases every command to itself, must not turn a
 * probe into thousands of spawns. Three independent limits (depth, breadth per
 * level, total calls) plus a duplicate-help guard bound the work.
 *
 * Implementation: task T3.
 */

import { NotImplementedError } from '../errors.js';
import type { SpecInput } from '../spec/schema.js';
import type { HelpCapture } from './help.js';

export const DEFAULT_MAX_DEPTH = 2;
export const DEFAULT_MAX_BREADTH = 25;
export const DEFAULT_MAX_CALLS = 60;

/** `help_excerpt` is for human review, not for feeding back to a model. */
export const HELP_EXCERPT_MAX_CHARS = 600;

export interface WalkOptions {
  /** Binary name as the operator typed it. */
  bin: string;
  /** `spec.bin_path` passthrough, when the binary is not on PATH. */
  binPath?: string;
  cwd: string;
  maxDepth?: number;
  maxBreadth?: number;
  maxCalls?: number;
  envPassthrough?: readonly string[];
  /** Progress sink. Diagnostics go to stderr; stdout stays clean. */
  onProgress?: (event: WalkProgress) => void;
}

export interface WalkProgress {
  readonly path: readonly string[];
  readonly depth: number;
  readonly callsUsed: number;
  readonly skipped?: 'duplicate-help' | 'unsafe-token' | 'visited' | 'budget' | 'no-help';
}

export interface WalkStats {
  readonly operations: number;
  readonly allowed: number;
  readonly risky: number;
  readonly helpCalls: number;
  readonly maxDepthReached: number;
  /** True when a cap stopped the walk before the tree was exhausted. */
  readonly truncated: boolean;
}

export interface WalkResult {
  /** Every operation and flag emitted with `allow: false`. */
  readonly spec: SpecInput;
  readonly stats: WalkStats;
  /** Captures keyed by joined path, retained for debugging. */
  readonly captures: ReadonlyMap<string, HelpCapture>;
}

/** Walk the tree and build the spec. The caller writes it via `spec/write.ts`. */
export async function walkCli(_options: WalkOptions): Promise<WalkResult> {
  throw new NotImplementedError('walkCli', 'T3');
}

/** `42 operations, 0 allowed, 11 risky` - the summary line `probe` prints. */
export function formatWalkStats(stats: WalkStats): string {
  const parts = [
    `${stats.operations} operations`,
    `${stats.allowed} allowed`,
    `${stats.risky} risky`,
  ];
  return stats.truncated ? `${parts.join(', ')} (truncated by caps)` : parts.join(', ');
}
