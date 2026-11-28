/**
 * Resolve a binary name to an absolute executable path.
 *
 * Windows is handled head-on: PATH entries are tried against PATHEXT, and a
 * resolved `.cmd` / `.bat` / `.ps1` shim is a hard error. Falling back to
 * `cmd.exe /c` would reintroduce exactly the shell interpolation this project
 * exists to remove, so we point the operator at `bin_path` instead.
 *
 * Implementation: task T2.
 */

import { NotImplementedError } from '../errors.js';

/** Extensions that are shell shims rather than real executables. */
export const SHIM_EXTENSIONS = ['.cmd', '.bat', '.ps1'] as const;

export interface ResolveBinOptions {
  /** Verbatim override from `spec.bin_path`. Must exist; no PATH search. */
  binPath?: string;
  /** Environment to read PATH / PATHEXT from. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Platform override, for tests. Defaults to `process.platform`. */
  platform?: NodeJS.Platform;
}

export interface ResolvedBin {
  /** Absolute path passed to `spawn`. */
  readonly path: string;
  /** The `bin` name from the spec, for messages and audit records. */
  readonly name: string;
  /** True when `bin_path` was used instead of a PATH search. */
  readonly fromBinPath: boolean;
}

/**
 * @throws BinNotFoundError when nothing matches on PATH or `bin_path` is missing.
 * @throws ShimError when the match is a `.cmd` / `.bat` / `.ps1` shim.
 */
export function resolveBin(_bin: string, _options: ResolveBinOptions = {}): ResolvedBin {
  throw new NotImplementedError('resolveBin', 'T2');
}

/** True when `filePath` ends in a shim extension (case-insensitive). */
export function isShim(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return SHIM_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Candidate absolute paths for `bin`, in PATH order, expanded over PATHEXT on
 * win32. Exported for `doctor` and for diagnosing shim errors.
 */
export function binCandidates(_bin: string, _options: ResolveBinOptions = {}): string[] {
  throw new NotImplementedError('binCandidates', 'T2');
}
