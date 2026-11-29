/**
 * Emit a Claude Code skill folder from the spec.
 *
 * The generated SKILL.md tells an agent two things: the tools it may call, and
 * - just as important - the notable operations that are denied, so it stops
 * retrying them and burning turns.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

import { CarabinerError, EXIT } from '../errors.js';
import { allowedFlags, allowedOperations, type NormalizedSpec } from '../spec/schema.js';
import { JSON_INDENT, MCP_JSON_FILENAME, buildMcpEntry } from './mcp-json.js';

/** Skill folders live under this prefix, relative to `--out`. */
export const SKILL_DIR_PREFIX = '.claude/skills';
export const SKILL_FILENAME = 'SKILL.md';

/** Cap on the denied-operations list; a 400-entry list is noise, not guidance. */
export const MAX_DENIED_LISTED = 20;

export interface EmitSkillOptions {
  spec: NormalizedSpec;
  /** Skill id. Defaults to the spec's `bin`. */
  name?: string;
  /** Output root. Defaults to cwd. */
  outDir?: string;
  /** Spec path written into the generated .mcp.json snippet, forward-slashed. */
  specPath?: string;
  /** Render to `content` only; `files` is empty and nothing is written. */
  stdout?: boolean;
}

export interface EmitResult {
  /** Absolute paths written. Empty when rendering to stdout. */
  readonly files: readonly string[];
  /** The rendered content, so `--stdout` and the writer share one code path. */
  readonly content: string;
}

function requireAllowedOps(spec: NormalizedSpec): void {
  if (allowedOperations(spec).length === 0) {
    throw new CarabinerError('spec allows no operations: nothing to emit', {
      code: 'E_NO_ALLOWED_OPS',
      exitCode: EXIT.NO_ALLOWED_OPS,
      fix: 'Set allow: true on at least one operation in the spec, then re-run `carabiner emit`.',
    });
  }
}

function skillName(options: EmitSkillOptions): string {
  return options.name ?? options.spec.bin;
}

/** Markdown table of the tools an agent may actually call. */
function renderAllowedTable(spec: NormalizedSpec): string {
  const rows = allowedOperations(spec).map((op) => {
    const argvPrefix = `${spec.bin} ${op.argv.join(' ')}`.trim();
    const flagKeys = allowedFlags(op).map((f) => f.argKey);
    const flagList = flagKeys.length ? flagKeys.join(', ') : '(none)';
    const confirm = op.confirm ? 'yes' : 'no';
    return `| \`${op.tool_name}\` | \`${argvPrefix}\` | ${flagList} | ${confirm} |`;
  });

  return [
    '| Tool | Argv prefix | Allowed args | Confirm required |',
    '| --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

/** A capped, human-readable list of notable denied operations. */
function renderDeniedList(spec: NormalizedSpec): string {
  const denied = spec.operations.filter((op) => !op.allow);
  if (denied.length === 0) return 'None - every probed operation is allowed.';

  const listed = denied.slice(0, MAX_DENIED_LISTED);
  const lines = listed.map((op) => `- \`${spec.bin} ${op.argv.join(' ')}\``);
  if (denied.length > listed.length) {
    lines.push(`- ...and ${denied.length - listed.length} more. See the spec for the full list.`);
  }
  return lines.join('\n');
}

/** Render SKILL.md without touching the filesystem. */
export function renderSkill(options: EmitSkillOptions): string {
  requireAllowedOps(options.spec);

  const spec = options.spec;
  const name = skillName(options);
  const allowed = allowedOperations(spec);
  const description = `${
    spec.description ?? `Typed, allowlisted access to ${spec.bin}.`
  } Exposes ${allowed.length} allowed operation${allowed.length === 1 ? '' : 's'}.`;

  const mcpEntry = buildMcpEntry({
    spec,
    name: options.name,
    specPath: options.specPath,
  });
  const mcpJsonSnippet = JSON.stringify(mcpEntry, null, JSON_INDENT);

  const lines = [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    '---',
    '',
    `# ${name}`,
    '',
    `This skill gives you typed, audited access to \`${spec.bin}\` through Carabiner.`,
    'Call the tools below exactly as described; arguments are validated and',
    'anything not listed here is refused before it ever reaches the binary.',
    '',
    '## Allowed tools',
    '',
    renderAllowedTable(spec),
    '',
    '## Not available',
    '',
    'These operations were probed but are denied. Do not retry them - they will',
    'always be refused:',
    '',
    renderDeniedList(spec),
    '',
    `## Connecting (${MCP_JSON_FILENAME})`,
    '',
    'Add this entry to your `.mcp.json` (or run `carabiner emit mcp-json`):',
    '',
    '```json',
    mcpJsonSnippet,
    '```',
    '',
  ];

  return `${lines.join('\n')}\n`;
}

/**
 * Write `<outDir>/.claude/skills/<name>/SKILL.md`.
 *
 * @throws CarabinerError (exit `NO_ALLOWED_OPS`) when the spec allows nothing.
 */
export function emitSkill(options: EmitSkillOptions): EmitResult {
  const content = renderSkill(options);

  if (options.stdout) {
    return { files: [], content };
  }

  const outDir = options.outDir
    ? isAbsolute(options.outDir)
      ? options.outDir
      : resolve(process.cwd(), options.outDir)
    : process.cwd();
  const name = skillName(options);
  const filePath = join(outDir, SKILL_DIR_PREFIX, name, SKILL_FILENAME);

  mkdirSync(join(outDir, SKILL_DIR_PREFIX, name), { recursive: true });
  writeFileSync(filePath, content, 'utf8');

  return { files: [filePath], content };
}
