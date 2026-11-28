/**
 * Read, validate and normalize a carabiner.yaml into a `NormalizedSpec`.
 *
 * This is the only entry point consumers (serve / doctor / emit) should use.
 * Every failure surfaces as a single `SpecError` carrying the YAML path, so the
 * operator sees `operations.push.flags[2].name: ...` rather than a zod dump.
 *
 * Implementation: task T1.
 */

import { NotImplementedError, SpecError } from '../errors.js';
import {
  type NormalizedOperation,
  type NormalizedSpec,
  type Spec,
  TOOL_NAME_RE,
} from './schema.js';

/** Default spec filename, resolved relative to cwd when `--spec` is omitted. */
export const DEFAULT_SPEC_FILENAME = 'carabiner.yaml';

/** Filenames tried, in order, when `--spec` is omitted. */
export const SPEC_FILENAME_CANDIDATES = [
  'carabiner.yaml',
  'carabiner.yml',
  '.carabiner.yaml',
] as const;

export interface LoadSpecOptions {
  /** Explicit path from `--spec`. When absent, candidates are tried in `cwd`. */
  specPath?: string;
  /** Directory used to resolve a relative `specPath` and the candidate list. */
  cwd?: string;
}

/**
 * Locate the spec file without reading it.
 *
 * @returns absolute path to the spec.
 * @throws SpecError when no candidate exists.
 */
export function resolveSpecPath(_options: LoadSpecOptions = {}): string {
  throw new NotImplementedError('resolveSpecPath', 'T1');
}

/** Read + parse + validate + normalize a spec from disk. */
export function loadSpec(_options: LoadSpecOptions = {}): NormalizedSpec {
  throw new NotImplementedError('loadSpec', 'T1');
}

/**
 * Validate and normalize an already-parsed YAML document.
 *
 * Split out from `loadSpec` so tests and `probe` can normalize in-memory specs
 * without touching the filesystem.
 */
export function parseSpec(_doc: unknown, _specPath?: string): NormalizedSpec {
  throw new NotImplementedError('parseSpec', 'T1');
}

/**
 * Normalize a schema-valid `Spec`:
 *   - derive `tool_name` per operation and reject duplicates,
 *   - derive camelCase `argKey` per flag/positional and reject duplicates in one op,
 *   - merge operation-level limits over `defaults`,
 *   - attach `id` / `yamlPath` for error messages and audit records.
 */
export function normalizeSpec(_spec: Spec, _specPath?: string): NormalizedSpec {
  throw new NotImplementedError('normalizeSpec', 'T1');
}

/* ------------------------------------------------------------------ *
 * Naming contract. Shared by load, probe, emit and the MCP tool builder
 * so a tool name is derived identically everywhere.
 * ------------------------------------------------------------------ */

/**
 * `git` + `['log']` -> `git_log`. Non-conforming characters collapse to `_`,
 * and the result is truncated to the 64-char MCP tool-name limit.
 */
export function deriveToolName(bin: string, argv: readonly string[]): string {
  const raw = [bin, ...argv].join('_');
  const sanitized = raw
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '');
  // Trim after truncating: a 64-char slice can land on a separator, and a name
  // ending in `_`/`-` would not survive a second pass through sanitizeToolName.
  const name = sanitized.slice(0, 64).replace(/[_-]+$/, '');
  if (!TOOL_NAME_RE.test(name)) {
    throw new SpecError(`cannot derive a valid tool name from "${raw}"`, {
      fix: 'Set an explicit tool_name on this operation.',
    });
  }
  return name;
}

/**
 * `--max-count` -> `maxCount`, `log-file` -> `logFile`.
 *
 * Agents address flags by this key; argv tokens always come from `flag.name`,
 * so this mapping is presentation-only and never reaches the child process.
 */
export function toArgKey(name: string): string {
  const stripped = name.replace(/^-+/, '');
  const camel = stripped
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('');
  const key = /^[0-9]/.test(camel) ? `_${camel}` : camel;
  if (!key) {
    throw new SpecError(`cannot derive an argument key from "${name}"`, {
      fix: 'Rename the flag or positional to contain at least one alphanumeric character.',
    });
  }
  return key;
}

/** YAML path helper: `operations.log.flags[2].name`. */
export function yamlPath(...segments: (string | number)[]): string {
  return segments.reduce<string>((acc, seg) => {
    if (typeof seg === 'number') return `${acc}[${seg}]`;
    return acc ? `${acc}.${seg}` : seg;
  }, '');
}

/** Convenience lookup used by the MCP server when dispatching a tool call. */
export function findOperationByToolName(
  spec: NormalizedSpec,
  toolName: string,
): NormalizedOperation | undefined {
  return spec.byToolName.get(toolName);
}
