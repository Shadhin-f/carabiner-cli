/**
 * The stdio MCP server.
 *
 * Per tool call, in strict order:
 *   1. zod-parse the arguments (unknown keys and bad types are refused by field path),
 *   2. resolve every `path`-typed value through the jail,
 *   3. apply confirm gating - unconfirmed calls either get a dry-run preview or a refusal,
 *   4. build argv from the per-flag allowlist and spawn through `runtime/exec`,
 *   5. append an audit record, including for refusals that never spawned,
 *   6. return text content, with a nonzero exit reported as `isError` plus output.
 *
 * `process.stdout` is reserved for MCP framing. Every diagnostic goes to stderr.
 *
 * Implementation: task T4.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { NotImplementedError } from '../errors.js';
import type { NormalizedSpec } from '../spec/schema.js';
import type { ToolDefinition } from './tool.js';

/** Advertised server identity. */
export const SERVER_NAME = 'carabiner';

export interface ServeOptions {
  spec: NormalizedSpec;
  /** Working directory for child processes and for `.carabiner/audit.jsonl`. */
  cwd: string;
  /** Diagnostics sink. Defaults to stderr; stdout must stay clean. */
  log?: (message: string) => void;
}

export interface CarabinerServer {
  readonly server: Server;
  /** Tool definitions registered at startup, in spec order. */
  readonly tools: readonly ToolDefinition[];
  /** Connect to a transport and start serving. */
  connect(transport: StdioServerTransport): Promise<void>;
  close(): Promise<void>;
}

/**
 * Build the server and register handlers for only the allowed operations.
 *
 * @throws CarabinerError (exit code `NO_ALLOWED_OPS`) when nothing is allowed -
 *         a server with zero tools is a misconfiguration, not a valid state.
 */
export function createServer(_options: ServeOptions): CarabinerServer {
  throw new NotImplementedError('createServer', 'T4');
}

/** Build the server, wire a `StdioServerTransport` and serve until stdin closes. */
export async function serveStdio(_options: ServeOptions): Promise<void> {
  throw new NotImplementedError('serveStdio', 'T4');
}

/** Label prefixed to dry-run previews returned in place of a mutation. */
export const PREVIEW_HEADER = '[dry-run preview]';

/** Appended to a preview so the agent knows how to proceed. */
export const CONFIRM_HINT = 'call again with confirm:true to execute';
