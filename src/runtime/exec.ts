/**
 * The ONLY module in this codebase that imports `node:child_process`.
 *
 * Every execution path - MCP tool calls, dry-run previews and probe's own
 * `--help` captures - funnels through `execCapture`, so the project has exactly
 * one audited spawn site. The invariants enforced here:
 *
 *   - `shell: false`, always, with an argv array (never a command string),
 *   - `windowsVerbatimArguments: false` so Node quotes arguments itself,
 *   - a filtered environment built from `env_passthrough` only,
 *   - output accumulation capped at `maxOutputBytes` with truncation flags,
 *   - a hard timeout: SIGTERM, then SIGKILL after a grace period (tree kill on win32),
 *   - redaction applied to captured output before it is returned.
 *
 * If you need to run something, extend this file. Do not import child_process
 * anywhere else; `tests/` asserts that.
 *
 * Implementation: task T2.
 */

import { NotImplementedError } from '../errors.js';

/** Grace period between SIGTERM and SIGKILL when a timeout fires. */
export const KILL_GRACE_MS = 2_000;

export interface ExecOptions {
  /** Absolute executable path from `resolveBin`. */
  binPath: string;
  /** Tokens after the binary. Literals from the spec plus validated values. */
  argv: readonly string[];
  /** Working directory for the child. */
  cwd: string;
  /** Wall-clock limit before SIGTERM. */
  timeoutMs: number;
  /** Per-stream capture cap, in bytes. */
  maxOutputBytes: number;
  /** Env var names allowed through to the child. Everything else is dropped. */
  envPassthrough: readonly string[];
  /** Source environment to filter. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Human-facing name of the binary, for messages. Defaults to basename. */
  binName?: string;
}

export interface ExecResult {
  readonly binPath: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  /** Null when the process was killed by a signal. */
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  /** Captured and redacted. */
  readonly stdout: string;
  readonly stderr: string;
  /** Bytes seen on the stream, including bytes dropped after the cap. */
  readonly stdoutBytes: number;
  readonly stderrBytes: number;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
  readonly timedOut: boolean;
  readonly durationMs: number;
}

/**
 * Spawn `binPath` with `argv`, capped and timed.
 *
 * Never throws for a nonzero exit - that is reported in `exitCode` so callers
 * can surface the child's own output. Only spawn failures (ENOENT, EACCES)
 * reject, as a `CarabinerError`.
 */
export async function execCapture(_options: ExecOptions): Promise<ExecResult> {
  throw new NotImplementedError('execCapture', 'T2');
}

/** Build the child environment from an allowlist of variable names. */
export function filterEnv(
  _envPassthrough: readonly string[],
  _env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  throw new NotImplementedError('filterEnv', 'T2');
}

/** Human-readable one-liner of the resolved command, for diagnostics only. */
export function describeCommand(binName: string, argv: readonly string[]): string {
  return [binName, ...argv].join(' ');
}
