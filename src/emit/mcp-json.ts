/**
 * Emit or merge an `.mcp.json` server entry.
 *
 * Merging is surgical: only this server's key is added or replaced, so running
 * `carabiner emit mcp-json` twice - or in a repo that already wires three other
 * MCP servers - never clobbers someone else's configuration.
 *
 * Implementation: task T6.
 */

import { NotImplementedError } from '../errors.js';
import type { NormalizedSpec } from '../spec/schema.js';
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
}

/** The single-server document, ignoring anything already on disk. */
export function buildMcpEntry(_options: EmitMcpJsonOptions): McpJsonDocument {
  throw new NotImplementedError('buildMcpEntry', 'T6');
}

/** Merge this server into an existing document, preserving unrelated keys. */
export function mergeMcpJson(
  _existing: unknown,
  _name: string,
  _entry: McpServerEntry,
): McpJsonDocument {
  throw new NotImplementedError('mergeMcpJson', 'T6');
}

/**
 * Write or merge `.mcp.json`.
 *
 * @throws CarabinerError (exit `NO_ALLOWED_OPS`) when the spec allows nothing.
 */
export function emitMcpJson(_options: EmitMcpJsonOptions): EmitResult {
  throw new NotImplementedError('emitMcpJson', 'T6');
}

/** Generated files always reference paths with `/`, even on Windows. */
export function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/');
}
