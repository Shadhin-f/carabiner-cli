/**
 * Path jail: every `path`-typed value an agent supplies must resolve inside one
 * of the configured `cwd_jail` roots.
 *
 * Containment is decided with `path.relative`, never string prefixes, and is
 * case-folded plus drive-letter aware on win32.
 *
 * Implementation: task T2.
 */

import { NotImplementedError } from '../errors.js';

export interface JailOptions {
  /** Jail roots from the effective limits, relative to `cwd` unless absolute. */
  roots: readonly string[];
  /** Directory relative values resolve against (the serve cwd). */
  cwd: string;
  platform?: NodeJS.Platform;
}

/**
 * Resolve `value` to an absolute path and assert containment.
 *
 * Rejects: NUL bytes, `..` escapes, absolute paths outside every root, and on
 * win32 a drive letter differing from the root's.
 *
 * @returns the absolute, normalized path to place in argv.
 * @throws JailError with the offending value and the roots it was checked against.
 */
export function resolveJailed(_value: string, _options: JailOptions): string {
  throw new NotImplementedError('resolveJailed', 'T2');
}

/** Non-throwing containment predicate, used by `doctor` and tests. */
export function isContained(
  _absolutePath: string,
  _root: string,
  _platform: NodeJS.Platform = process.platform,
): boolean {
  throw new NotImplementedError('isContained', 'T2');
}

/** Absolute, normalized jail roots. Exported so `doctor` can report them. */
export function resolveRoots(_options: JailOptions): string[] {
  throw new NotImplementedError('resolveRoots', 'T2');
}

/**
 * True when a jail root is effectively unbounded: a filesystem root, a bare
 * drive (`C:\`), or `~`. `doctor` treats these as critical.
 */
export function isUnboundedRoot(root: string): boolean {
  const trimmed = root.trim();
  return (
    trimmed === '/' ||
    trimmed === '\\' ||
    trimmed === '~' ||
    trimmed.startsWith('~/') ||
    /^[a-zA-Z]:[\\/]?$/.test(trimmed)
  );
}
