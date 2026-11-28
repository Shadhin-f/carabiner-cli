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

import { existsSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

import { BinNotFoundError, ShimError } from '../errors.js';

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
export function resolveBin(bin: string, options: ResolveBinOptions = {}): ResolvedBin {
  if (options.binPath) {
    const resolved = isAbsolute(options.binPath) ? options.binPath : resolve(options.binPath);
    if (!existsSync(resolved) || !statSync(resolved).isFile()) {
      throw new BinNotFoundError(`bin_path does not exist: ${resolved}`, {
        fix: 'Check the `bin_path` entry in carabiner.yaml.',
      });
    }
    if (isShim(resolved)) {
      throw new ShimError(
        `bin_path points to a shell shim, which cannot be spawned without a shell: ${resolved}`,
        { fix: 'Point `bin_path` at the real executable (e.g. the .exe behind the shim).' },
      );
    }
    return { path: resolved, name: bin, fromBinPath: true };
  }

  const candidates = binCandidates(bin, options);
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      if (isShim(candidate)) {
        throw new ShimError(
          `"${bin}" resolved to a shell shim (${candidate}), which cannot be run without a shell`,
          {
            fix: `Set \`bin_path\` in carabiner.yaml to the real executable behind ${bin}, not the .cmd/.bat/.ps1 shim.`,
          },
        );
      }
      return { path: candidate, name: bin, fromBinPath: false };
    }
  }

  throw new BinNotFoundError(`"${bin}" was not found on PATH`, {
    fix: 'Install the binary, add it to PATH, or set `bin_path` in carabiner.yaml.',
  });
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
export function binCandidates(bin: string, options: ResolveBinOptions = {}): string[] {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const pathDirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);

  if (platform !== 'win32') {
    return pathDirs.map((dir) => join(dir, bin));
  }

  const alreadyHasExt = /\.[a-z0-9]+$/i.test(bin);
  const pathext = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(delimiter).filter(Boolean);
  const candidates: string[] = [];
  for (const dir of pathDirs) {
    if (alreadyHasExt) {
      candidates.push(join(dir, bin));
    }
    for (const ext of pathext) {
      candidates.push(join(dir, `${bin}${ext.toLowerCase()}`));
    }
  }
  return candidates;
}
