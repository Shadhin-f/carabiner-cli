/**
 * Capture `--help` output for a subcommand path.
 *
 * CLIs are inconsistent: some want `--help`, some only `-h`, some only
 * `help <path>`, and plenty print help on stderr with a nonzero exit. We try
 * each strategy through `runtime/exec` and keep the most informative capture.
 *
 * Implementation: task T3.
 */

import { NotImplementedError } from '../errors.js';
import type { ResolvedBin } from '../runtime/resolve-bin.js';

/** Help invocations are short-lived; a hung CLI should not stall a probe. */
export const HELP_TIMEOUT_MS = 8_000;

/** Help text is large but bounded. */
export const HELP_MAX_OUTPUT_BYTES = 256_000;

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
}

/**
 * @returns the best capture, or undefined when every strategy came back empty.
 */
export async function captureHelp(
  _path: readonly string[],
  _options: CaptureHelpOptions,
): Promise<HelpCapture | undefined> {
  throw new NotImplementedError('captureHelp', 'T3');
}

/** The argv tokens a given strategy uses for `path`. */
export function helpArgv(_path: readonly string[], _strategy: HelpStrategy): string[] {
  throw new NotImplementedError('helpArgv', 'T3');
}

/** Stable short hash of help text, for the duplicate-help loop guard. */
export function hashHelp(_text: string): string {
  throw new NotImplementedError('hashHelp', 'T3');
}
