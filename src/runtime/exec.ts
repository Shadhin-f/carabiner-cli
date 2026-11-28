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

import { spawn } from 'node:child_process';

import { CarabinerError } from '../errors.js';
import { redactString } from './redact.js';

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
export async function execCapture(options: ExecOptions): Promise<ExecResult> {
  const sourceEnv = options.env ?? process.env;
  const env = filterEnv(options.envPassthrough, sourceEnv);
  const start = Date.now();

  return new Promise<ExecResult>((resolvePromise, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(options.binPath, options.argv as string[], {
        cwd: options.cwd,
        env,
        shell: false,
        windowsHide: true,
        windowsVerbatimArguments: false,
      });
    } catch (cause) {
      reject(
        new CarabinerError(`failed to spawn ${options.binName ?? options.binPath}`, {
          code: 'E_SPAWN',
          cause,
        }),
      );
      return;
    }

    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutTruncated = false;
    let stderrTruncated = false;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;
    let settled = false;
    let killGraceTimer: NodeJS.Timeout | undefined;

    const accumulate = (
      chunk: Buffer,
      chunks: Buffer[],
      currentBytes: number,
      truncated: boolean,
    ): [number, boolean] => {
      if (truncated) return [currentBytes + chunk.length, true];
      const remaining = options.maxOutputBytes - currentBytes;
      if (remaining <= 0) return [currentBytes + chunk.length, true];
      if (chunk.length <= remaining) {
        chunks.push(chunk);
        return [currentBytes + chunk.length, false];
      }
      chunks.push(chunk.subarray(0, remaining));
      return [currentBytes + chunk.length, true];
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      [stdoutBytes, stdoutTruncated] = accumulate(chunk, stdoutChunks, stdoutBytes, stdoutTruncated);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      [stderrBytes, stderrTruncated] = accumulate(chunk, stderrChunks, stderrBytes, stderrTruncated);
    });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      killTree(child, 'SIGTERM');
      killGraceTimer = setTimeout(() => {
        killTree(child, 'SIGKILL');
      }, KILL_GRACE_MS);
    }, options.timeoutMs);

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killGraceTimer) clearTimeout(killGraceTimer);
      const durationMs = Date.now() - start;
      const stdout = redactString(Buffer.concat(stdoutChunks).toString('utf8'), sourceEnv);
      const stderr = redactString(Buffer.concat(stderrChunks).toString('utf8'), sourceEnv);
      resolvePromise({
        binPath: options.binPath,
        argv: options.argv,
        cwd: options.cwd,
        exitCode,
        signal,
        stdout,
        stderr,
        stdoutBytes,
        stderrBytes,
        stdoutTruncated,
        stderrTruncated,
        timedOut,
        durationMs,
      });
    };

    child.on('error', (cause) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killGraceTimer) clearTimeout(killGraceTimer);
      reject(
        new CarabinerError(`failed to spawn ${options.binName ?? options.binPath}`, {
          code: 'E_SPAWN',
          cause,
        }),
      );
    });

    child.on('close', (exitCode, signal) => {
      finish(exitCode, signal);
    });
  });
}

/** SIGTERM/SIGKILL a child, including its descendants on win32 via taskkill. */
function killTree(child: ReturnType<typeof spawn>, signal: NodeJS.Signals): void {
  if (process.platform === 'win32') {
    if (child.pid !== undefined) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true });
    }
    return;
  }
  child.kill(signal);
}

/** Build the child environment from an allowlist of variable names. */
export function filterEnv(
  envPassthrough: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const filtered: NodeJS.ProcessEnv = {};
  for (const name of envPassthrough) {
    const value = env[name];
    if (value !== undefined) filtered[name] = value;
  }
  return filtered;
}

/** Human-readable one-liner of the resolved command, for diagnostics only. */
export function describeCommand(binName: string, argv: readonly string[]): string {
  return [binName, ...argv].join(' ');
}
