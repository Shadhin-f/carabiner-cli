/**
 * Capture `--help` output for a subcommand path.
 *
 * CLIs are inconsistent: some want `--help`, some only `-h`, some only
 * `help <path>`, and plenty print help on stderr with a nonzero exit. We try
 * each strategy through `runtime/exec` and keep the most informative capture.
 *
 * Implementation: task T3.
 */

import { createHash } from 'node:crypto';

import { execCapture } from '../runtime/exec.js';
import type { ResolvedBin } from '../runtime/resolve-bin.js';

/** Help invocations are short-lived; a hung CLI should not stall a probe. */
export const HELP_TIMEOUT_MS = 8_000;

/** Help text is large but bounded. */
export const HELP_MAX_OUTPUT_BYTES = 256_000;

/**
 * Pager/color env vars forced on top of whatever `envPassthrough` the caller
 * configured. Some CLIs invoke a pager or colorize `--help`, which would
 * otherwise hang the probe or pollute the captured text with ANSI codes.
 */
export const HELP_FORCED_ENV: Readonly<Record<string, string>> = {
  PAGER: 'cat',
  GIT_PAGER: 'cat',
  NO_COLOR: '1',
  TERM: 'dumb',
};

/** Strategies tried, in order, until one yields usable text. */
export type HelpStrategy = 'long-flag' | 'short-flag' | 'help-subcommand';

export const HELP_STRATEGIES: readonly HelpStrategy[] = [
  'long-flag',
  'short-flag',
  'help-subcommand',
];

export interface HelpCapture {
  /** Subcommand tokens this help describes. Empty for the root. */
  readonly path: readonly string[];
  /** The winning text, from stdout or stderr. */
  readonly text: string;
  readonly strategy: HelpStrategy;
  /** Which stream the text came from. */
  readonly stream: 'stdout' | 'stderr';
  readonly exitCode: number | null;
  /** Stable hash of `text`, used by the walker's loop guard. */
  readonly hash: string;
}

export interface CaptureHelpOptions {
  bin: ResolvedBin;
  cwd: string;
  envPassthrough: readonly string[];
  timeoutMs?: number;
  maxOutputBytes?: number;
  /**
   * Mutable call budget shared across an entire walk. Decremented once per
   * spawn attempted here; once it reaches zero, no further attempts are made.
   * Omit to run every strategy unconditionally.
   */
  budget?: { remaining: number };
  /**
   * Fixed argv tokens prepended before `path` on every invocation. Used for
   * binaries invoked through a runtime, e.g. `node some-cli.mjs <path...>`;
   * real `bin`-resolved CLIs leave this empty.
   */
  argvPrefix?: readonly string[];
}

/**
 * @returns the best capture, or undefined when every strategy came back empty
 * (or the budget ran out before any attempt).
 */
export async function captureHelp(
  path: readonly string[],
  options: CaptureHelpOptions,
): Promise<HelpCapture | undefined> {
  const envPassthrough = [...new Set([...options.envPassthrough, ...Object.keys(HELP_FORCED_ENV)])];
  const env = { ...process.env, ...HELP_FORCED_ENV };

  let best: HelpCapture | undefined;
  let bestLength = -1;

  for (const strategy of HELP_STRATEGIES) {
    if (options.budget) {
      if (options.budget.remaining <= 0) break;
      options.budget.remaining -= 1;
    }

    const argv = [...(options.argvPrefix ?? []), ...helpArgv(path, strategy)];
    const result = await execCapture({
      binPath: options.bin.path,
      argv,
      cwd: options.cwd,
      timeoutMs: options.timeoutMs ?? HELP_TIMEOUT_MS,
      maxOutputBytes: options.maxOutputBytes ?? HELP_MAX_OUTPUT_BYTES,
      envPassthrough,
      env,
      binName: options.bin.name,
    });

    const stdoutText = result.stdout.trim();
    const stderrText = result.stderr.trim();
    const useStdout = stdoutText.length > 0;
    const text = useStdout ? result.stdout : result.stderr;
    const length = useStdout ? stdoutText.length : stderrText.length;

    if (length > 0) {
      const capture: HelpCapture = {
        path,
        text,
        strategy,
        stream: useStdout ? 'stdout' : 'stderr',
        exitCode: result.exitCode,
        hash: hashHelp(text),
      };
      if (length > bestLength) {
        best = capture;
        bestLength = length;
      }
      if (useStdout && result.exitCode === 0) {
        return capture;
      }
    }
  }

  return best;
}

/** The argv tokens a given strategy uses for `path`. */
export function helpArgv(path: readonly string[], strategy: HelpStrategy): string[] {
  switch (strategy) {
    case 'long-flag':
      return [...path, '--help'];
    case 'short-flag':
      return [...path, '-h'];
    case 'help-subcommand':
      return ['help', ...path];
  }
}

/** Stable short hash of help text, for the duplicate-help loop guard. */
export function hashHelp(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}
