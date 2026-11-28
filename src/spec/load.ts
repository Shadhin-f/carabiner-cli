/**
 * Read, validate and normalize a carabiner.yaml into a `NormalizedSpec`.
 *
 * This is the only entry point consumers (serve / doctor / emit) should use.
 * Every failure surfaces as a single `SpecError` carrying the YAML path, so the
 * operator sees `operations.push.flags[2].name: ...` rather than a zod dump.
 *
 * Implementation: task T1.
 */

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { parse as parseYaml } from 'yaml';
import { ZodError } from 'zod';

import { SpecError } from '../errors.js';
import {
  SpecSchema,
  type EffectiveLimits,
  type NormalizedFlag,
  type NormalizedOperation,
  type NormalizedPositional,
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
export function resolveSpecPath(options: LoadSpecOptions = {}): string {
  const cwd = options.cwd ?? process.cwd();
  if (options.specPath) {
    const resolved = isAbsolute(options.specPath) ? options.specPath : join(cwd, options.specPath);
    if (!existsSync(resolved)) {
      throw new SpecError(`spec file not found: ${resolved}`, {
        fix: 'Check the path passed to --spec, or run `carabiner probe` to generate one.',
      });
    }
    return resolved;
  }
  for (const candidate of SPEC_FILENAME_CANDIDATES) {
    const resolved = join(cwd, candidate);
    if (existsSync(resolved)) return resolved;
  }
  throw new SpecError(
    `no spec file found (tried ${SPEC_FILENAME_CANDIDATES.join(', ')} in ${cwd})`,
    { fix: 'Run `carabiner probe <bin>` to generate a carabiner.yaml, or pass --spec explicitly.' },
  );
}

/** Read + parse + validate + normalize a spec from disk. */
export function loadSpec(options: LoadSpecOptions = {}): NormalizedSpec {
  const specPath = resolveSpecPath(options);
  let raw: string;
  try {
    raw = readFileSync(specPath, 'utf8');
  } catch (cause) {
    throw new SpecError(`cannot read spec file: ${specPath}`, { cause });
  }
  let doc: unknown;
  try {
    doc = parseYaml(raw);
  } catch (cause) {
    throw new SpecError(`cannot parse spec file as YAML: ${specPath}`, {
      fix: 'Check for YAML syntax errors (indentation, unescaped colons, etc).',
      cause,
    });
  }
  return parseSpec(doc, specPath);
}

/**
 * Validate and normalize an already-parsed YAML document.
 *
 * Split out from `loadSpec` so tests and `probe` can normalize in-memory specs
 * without touching the filesystem.
 */
export function parseSpec(doc: unknown, specPath?: string): NormalizedSpec {
  const result = SpecSchema.safeParse(doc);
  if (!result.success) {
    throw zodErrorToSpecError(result.error);
  }
  return normalizeSpec(result.data, specPath);
}

/**
 * Normalize a schema-valid `Spec`:
 *   - derive `tool_name` per operation and reject duplicates,
 *   - derive camelCase `argKey` per flag/positional and reject duplicates in one op,
 *   - merge operation-level limits over `defaults`,
 *   - attach `id` / `yamlPath` for error messages and audit records.
 */
export function normalizeSpec(spec: Spec, specPath?: string): NormalizedSpec {
  const operations: NormalizedOperation[] = [];
  const byToolName = new Map<string, NormalizedOperation>();

  for (const [id, op] of Object.entries(spec.operations)) {
    const opPath = yamlPath('operations', id);

    let toolName: string;
    if (op.tool_name) {
      toolName = op.tool_name;
    } else {
      try {
        toolName = deriveToolName(spec.bin, op.argv);
      } catch (cause) {
        throw new SpecError((cause as Error).message, {
          path: yamlPath('operations', id, 'argv'),
          fix: 'Set an explicit tool_name on this operation.',
          cause,
        });
      }
    }
    if (byToolName.has(toolName)) {
      throw new SpecError(`duplicate tool_name "${toolName}"`, {
        path: yamlPath('operations', id, 'tool_name'),
        fix: 'Set a distinct tool_name on this operation (derived names collide, e.g. "docker compose up" vs "docker-compose up").',
      });
    }

    const seenArgKeys = new Set<string>();
    const flags: NormalizedFlag[] = op.flags.map((flag, i) => {
      const flagPath = yamlPath('operations', id, 'flags', i, 'name');
      let argKey: string;
      try {
        argKey = toArgKey(flag.name);
      } catch (cause) {
        throw new SpecError((cause as Error).message, { path: flagPath, cause });
      }
      if (seenArgKeys.has(argKey)) {
        throw new SpecError(`duplicate argument key "${argKey}" derived from "${flag.name}"`, {
          path: flagPath,
          fix: 'Rename this flag, or an earlier flag/positional, so their derived arg keys differ.',
        });
      }
      seenArgKeys.add(argKey);
      return { ...flag, argKey };
    });

    const positionals: NormalizedPositional[] = op.positionals.map((positional, i) => {
      const posPath = yamlPath('operations', id, 'positionals', i, 'name');
      let argKey: string;
      try {
        argKey = toArgKey(positional.name);
      } catch (cause) {
        throw new SpecError((cause as Error).message, { path: posPath, cause });
      }
      if (seenArgKeys.has(argKey)) {
        throw new SpecError(
          `duplicate argument key "${argKey}" derived from "${positional.name}"`,
          {
            path: posPath,
            fix: 'Rename this positional, or an earlier flag/positional, so their derived arg keys differ.',
          },
        );
      }
      seenArgKeys.add(argKey);
      return { ...positional, argKey };
    });

    const limits: EffectiveLimits = {
      timeout_ms: op.timeout_ms ?? spec.defaults.timeout_ms,
      max_output_bytes: op.max_output_bytes ?? spec.defaults.max_output_bytes,
      cwd_jail: op.cwd_jail ?? spec.defaults.cwd_jail,
      env_passthrough: spec.defaults.env_passthrough,
    };

    const { flags: _flags, positionals: _positionals, tool_name: _toolName, ...rest } = op;
    const normalizedOp: NormalizedOperation = {
      ...rest,
      id,
      tool_name: toolName,
      flags,
      positionals,
      limits,
      yamlPath: opPath,
    };
    operations.push(normalizedOp);
    byToolName.set(toolName, normalizedOp);
  }

  const { operations: _rawOperations, ...specRest } = spec;
  return {
    ...specRest,
    operations,
    byToolName,
    ...(specPath ? { specPath } : {}),
  };
}

/** Translate the first zod issue into a `SpecError` with a YAML path and fix hint. */
function zodErrorToSpecError(error: ZodError): SpecError {
  const issue = error.issues[0];
  if (!issue) {
    return new SpecError('spec failed schema validation');
  }

  const issuePath = issue.path as (string | number)[];

  if (issue.code === 'unrecognized_keys') {
    const keys = (issue as { keys: string[] }).keys;
    const base = issuePath.length ? yamlPath(...issuePath) : '';
    return new SpecError(`unrecognized key${keys.length > 1 ? 's' : ''}: ${keys.join(', ')}`, {
      path: base ? `${base}.${keys[0]}` : keys[0],
      fix: 'Remove the unknown key, or check for a typo against the documented schema.',
    });
  }

  const path = yamlPath(...issuePath);
  if (issuePath[issuePath.length - 1] === 'version') {
    return new SpecError(issue.message, {
      path,
      fix: 'Only spec version 1 is supported.',
    });
  }
  if (issuePath[issuePath.length - 1] === 'enum') {
    return new SpecError(issue.message, {
      path,
      fix: 'A flag or positional of type "enum" requires a non-empty `enum:` list.',
    });
  }

  return new SpecError(issue.message, { path });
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
