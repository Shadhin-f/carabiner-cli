/**
 * Emit or merge an `.mcp.json` server entry.
 *
 * Merging is surgical: only this server's key is added or replaced, so running
 * `carabiner emit mcp-json` twice - or in a repo that already wires three other
 * MCP servers - never clobbers someone else's configuration.
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import { CarabinerError, EXIT } from '../errors.js';
import { allowedOperations, type NormalizedSpec } from '../spec/schema.js';
import type { EmitResult } from './skill.js';

export const MCP_JSON_FILENAME = '.mcp.json';

/** Generated files use 2-space JSON, matching the Claude Code convention. */
export const JSON_INDENT = 2;

export interface McpServerEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface McpJsonDocument {
  mcpServers: Record<string, McpServerEntry>;
  /** Unrelated top-level keys are preserved verbatim on merge. */
  [key: string]: unknown;
}

export interface EmitMcpJsonOptions {
  spec: NormalizedSpec;
  /** Server key in `mcpServers`. Defaults to `carabiner-<bin>`. */
  name?: string;
  /** Target `.mcp.json` path, or a directory. Defaults to `<cwd>/.mcp.json`. */
  outPath?: string;
  /** Spec path recorded in `args`. Always written with forward slashes. */
  specPath?: string;
  cwd?: string;
  /** Render to `content` only; `files` is empty and nothing is written. */
  stdout?: boolean;
}

/** Default server name, e.g. `carabiner-git`. */
export function defaultServerName(spec: NormalizedSpec): string {
  return `carabiner-${spec.bin}`;
}

/** The single-server document, ignoring anything already on disk. */
export function buildMcpEntry(options: EmitMcpJsonOptions): McpJsonDocument {
  if (allowedOperations(options.spec).length === 0) {
    throw new CarabinerError('spec allows no operations: nothing to emit', {
      code: 'E_NO_ALLOWED_OPS',
      exitCode: EXIT.NO_ALLOWED_OPS,
      fix: 'Set allow: true on at least one operation in the spec, then re-run `carabiner emit`.',
    });
  }

  const name = options.name ?? defaultServerName(options.spec);
  const specPath = toPosixPath(options.specPath ?? 'carabiner.yaml');
  const entry: McpServerEntry = {
    command: 'npx',
    args: ['-y', 'carabiner', 'serve', '--spec', specPath],
    env: {},
  };
  return { mcpServers: { [name]: entry } };
}

/** Merge this server into an existing document, preserving unrelated keys. */
export function mergeMcpJson(
  existing: unknown,
  name: string,
  entry: McpServerEntry,
): McpJsonDocument {
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {};
  const existingServers =
    base.mcpServers && typeof base.mcpServers === 'object' && !Array.isArray(base.mcpServers)
      ? (base.mcpServers as Record<string, McpServerEntry>)
      : {};

  return {
    ...base,
    mcpServers: { ...existingServers, [name]: entry },
  } as McpJsonDocument;
}

/**
 * Write or merge `.mcp.json`.
 *
 * @throws CarabinerError (exit `NO_ALLOWED_OPS`) when the spec allows nothing.
 */
export function emitMcpJson(options: EmitMcpJsonOptions): EmitResult {
  const built = buildMcpEntry(options);
  const name = options.name ?? defaultServerName(options.spec);
  const entry = built.mcpServers[name] as McpServerEntry;

  if (options.stdout) {
    return { files: [], content: `${JSON.stringify(built, null, JSON_INDENT)}\n` };
  }

  const cwd = options.cwd ?? process.cwd();
  let outPath = options.outPath
    ? isAbsolute(options.outPath)
      ? options.outPath
      : resolve(cwd, options.outPath)
    : resolve(cwd, MCP_JSON_FILENAME);

  if (existsSync(outPath) && statSync(outPath).isDirectory()) {
    outPath = join(outPath, MCP_JSON_FILENAME);
  }

  const existingDoc: unknown = existsSync(outPath)
    ? JSON.parse(readFileSync(outPath, 'utf8'))
    : undefined;

  const document = existingDoc ? mergeMcpJson(existingDoc, name, entry) : built;
  const content = `${JSON.stringify(document, null, JSON_INDENT)}\n`;

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, content, 'utf8');
  return { files: [outPath], content };
}

/** Generated files always reference paths with `/`, even on Windows. */
export function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/');
}
