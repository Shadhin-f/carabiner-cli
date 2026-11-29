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

import { resolveBin } from '../runtime/resolve-bin.js';
import { SPEC_DEFAULTS, SPEC_VERSION } from '../spec/schema.js';
import type { FlagInput, OperationInput, PositionalInput, SpecInput } from '../spec/schema.js';
import { captureHelp, type HelpCapture } from './help.js';
import { parseEnumMetavar, parseHelp, SAFE_SUBCOMMAND_RE } from './parse.js';
import { scoreRisk } from './risk.js';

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
  /** Forwarded to `captureHelp`; see `CaptureHelpOptions.argvPrefix`. */
  argvPrefix?: readonly string[];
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

interface QueueItem {
  readonly path: readonly string[];
  readonly depth: number;
}

/** Walk the tree and build the spec. The caller writes it via `spec/write.ts`. */
export async function walkCli(options: WalkOptions): Promise<WalkResult> {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxBreadth = options.maxBreadth ?? DEFAULT_MAX_BREADTH;
  const maxCalls = options.maxCalls ?? DEFAULT_MAX_CALLS;
  const envPassthrough = options.envPassthrough ?? SPEC_DEFAULTS.env_passthrough;
  const resolved = resolveBin(options.bin, { binPath: options.binPath });

  const budget = { remaining: maxCalls };
  const captures = new Map<string, HelpCapture>();
  const visited = new Set<string>();
  const summaries = new Map<string, string>();
  const operations: Record<string, OperationInput> = {};

  let maxDepthReached = 0;
  let truncated = false;

  const queue: QueueItem[] = [{ path: [], depth: 0 }];

  while (queue.length > 0) {
    if (budget.remaining <= 0) {
      truncated = true;
      break;
    }

    const item = queue.shift()!;
    const key = item.path.join(' ');
    if (visited.has(key)) continue;
    visited.add(key);

    const capture = await captureHelp(item.path, {
      bin: resolved,
      cwd: options.cwd,
      envPassthrough,
      budget,
      argvPrefix: options.argvPrefix,
    });

    options.onProgress?.({
      path: item.path,
      depth: item.depth,
      callsUsed: maxCalls - budget.remaining,
      ...(capture ? {} : { skipped: 'no-help' as const }),
    });

    if (!capture) continue;

    if (item.path.length > 0) {
      const parentKey = item.path.slice(0, -1).join(' ');
      const parentCapture = captures.get(parentKey);
      if (parentCapture && parentCapture.hash === capture.hash) {
        options.onProgress?.({
          path: item.path,
          depth: item.depth,
          callsUsed: maxCalls - budget.remaining,
          skipped: 'duplicate-help',
        });
        continue;
      }
    }

    captures.set(key, capture);
    maxDepthReached = Math.max(maxDepthReached, item.depth);

    const parsed = parseHelp(capture.text);

    if (item.path.length > 0) {
      const id = item.path.join('_');
      const risk = scoreRisk(item.path);

      const flags: FlagInput[] = parsed.flags.map((flag) => {
        const flagRisk = scoreRisk(item.path, flag.name);
        const enumMembers = flag.type === 'enum' && flag.arg_name ? parseEnumMetavar(flag.arg_name) : undefined;
        return {
          name: flag.name,
          ...(flag.alias !== undefined ? { alias: flag.alias } : {}),
          type: flag.type,
          ...(flag.arg_name !== undefined ? { arg_name: flag.arg_name } : {}),
          joiner: flag.joiner,
          allow: false,
          ...(enumMembers !== undefined ? { enum: enumMembers } : {}),
          risk: flagRisk,
          ...(flag.description !== undefined ? { description: flag.description } : {}),
        } satisfies FlagInput;
      });

      const positionals: PositionalInput[] = parsed.positionals.map((positional) => ({
        name: positional.name,
        type: positional.type,
        required: positional.required,
        variadic: positional.variadic,
      }));

      const description = summaries.get(key);

      operations[id] = {
        ...(description ? { description } : {}),
        argv: [...item.path],
        allow: false,
        risk,
        flags,
        positionals,
        help_excerpt: capture.text.slice(0, HELP_EXCERPT_MAX_CHARS),
      } satisfies OperationInput;
    }

    if (item.depth < maxDepth) {
      const safeChildren = parsed.subcommands.filter((sc) => SAFE_SUBCOMMAND_RE.test(sc.name));
      const children = safeChildren.slice(0, maxBreadth);
      if (safeChildren.length > children.length) truncated = true;

      for (const child of children) {
        const childPath = [...item.path, child.name];
        const childKey = childPath.join(' ');
        if (visited.has(childKey)) continue;
        if (child.summary) summaries.set(childKey, child.summary);
        queue.push({ path: childPath, depth: item.depth + 1 });
      }
    } else if (parsed.subcommands.length > 0) {
      truncated = true;
    }
  }

  let riskyOps = 0;
  for (const op of Object.values(operations)) {
    const flagsRisky = (op.flags ?? []).some((f) => (f.risk?.length ?? 0) > 0);
    if ((op.risk?.length ?? 0) > 0 || flagsRisky) riskyOps++;
  }

  const spec: SpecInput = {
    version: SPEC_VERSION,
    bin: options.bin,
    ...(options.binPath ? { bin_path: options.binPath } : {}),
    operations,
  };

  const stats: WalkStats = {
    operations: Object.keys(operations).length,
    allowed: 0,
    risky: riskyOps,
    helpCalls: maxCalls - budget.remaining,
    maxDepthReached,
    truncated,
  };

  return { spec, stats, captures };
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
