/**
 * Path jail: every `path`-typed value an agent supplies must resolve inside one
 * of the configured `cwd_jail` roots.
 *
 * Containment is decided with `path.relative`, never string prefixes, and is
 * case-folded plus drive-letter aware on win32.
 *
 * Implementation: task T2.
 */

import { isAbsolute, relative, resolve } from 'node:path';

import { JailError } from '../errors.js';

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
export function resolveJailed(value: string, options: JailOptions): string {
  const platform = options.platform ?? process.platform;
  if (value.includes('\0')) {
    throw new JailError(`path contains a NUL byte: ${JSON.stringify(value)}`, {
      fix: 'Remove embedded NUL bytes from the path.',
    });
  }

  const absolute = isAbsolute(value) ? resolve(value) : resolve(options.cwd, value);
  const roots = resolveRoots(options);

  for (const root of roots) {
    if (isContained(absolute, root, platform)) {
      return absolute;
    }
  }

  throw new JailError(
    `path escapes the configured jail: ${JSON.stringify(value)} (resolved to ${absolute})`,
    { fix: `Use a path inside one of: ${roots.join(', ')}` },
  );
}

/** Non-throwing containment predicate, used by `doctor` and tests. */
export function isContained(
  absolutePath: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const win32 = platform === 'win32';
  const a = win32 ? absolutePath.toLowerCase() : absolutePath;
  const r = win32 ? root.toLowerCase() : root;

  if (win32) {
    const driveOf = (p: string): string | undefined => /^[a-z]:/.exec(p)?.[0];
    const aDrive = driveOf(a);
    const rDrive = driveOf(r);
    if (aDrive && rDrive && aDrive !== rDrive) return false;
  }

  const rel = relative(r, a);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Absolute, normalized jail roots. Exported so `doctor` can report them. */
export function resolveRoots(options: JailOptions): string[] {
  return options.roots.map((root) => (isAbsolute(root) ? resolve(root) : resolve(options.cwd, root)));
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
