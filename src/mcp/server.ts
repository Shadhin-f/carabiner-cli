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

import { createRequire } from 'node:module';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { appendAudit, type AuditRecord, type AuditRefusal } from '../audit/log.js';
import { CarabinerError, EXIT } from '../errors.js';
import { buildArgv, type ArgValue, type ToolArgs } from '../runtime/argv.js';
import { execCapture } from '../runtime/exec.js';
import { resolveJailed } from '../runtime/jail.js';
import { resolveBin } from '../runtime/resolve-bin.js';
import { allowedOperations, type NormalizedOperation, type NormalizedSpec } from '../spec/schema.js';
import { CONFIRM_ARG_KEY, opToTool, type ToolDefinition } from './tool.js';

const require = createRequire(import.meta.url);
const pkg = require('../../package.json') as { version: string };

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
export function createServer(options: ServeOptions): CarabinerServer {
  const log = options.log ?? ((message: string) => process.stderr.write(`${message}\n`));
  const { spec, cwd } = options;

  const allowed = allowedOperations(spec);
  if (allowed.length === 0) {
    log(`carabiner: spec "${spec.bin}" has no allowed operations - nothing to serve.`);
    throw new CarabinerError(`no operations are allowed in this spec`, {
      code: 'E_NO_ALLOWED_OPS',
      exitCode: EXIT.NO_ALLOWED_OPS,
      fix: 'Set `allow: true` on at least one operation in carabiner.yaml.',
    });
  }

  const bin = resolveBin(spec.bin, { binPath: spec.bin_path });
  const tools = allowed.map((op) => opToTool(op, spec.bin));
  const byName = new Map(tools.map((t) => [t.name, t]));

  const server = new Server({ name: SERVER_NAME, version: pkg.version }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) =>
    handleCallTool(request.params.name, request.params.arguments ?? {}, { byName, bin: bin.path, cwd, log }),
  );

  return {
    server,
    tools,
    connect: (transport) => server.connect(transport),
    close: () => server.close(),
  };
}

/** Build the server, wire a `StdioServerTransport` and serve until stdin closes. */
export async function serveStdio(options: ServeOptions): Promise<void> {
  const carabinerServer = createServer(options);
  const transport = new StdioServerTransport();
  await carabinerServer.connect(transport);
}

interface CallToolContext {
  readonly byName: ReadonlyMap<string, ToolDefinition>;
  readonly bin: string;
  readonly cwd: string;
  readonly log: (message: string) => void;
}

/** Text content wrapper matching `CallToolResult`. */
function textResult(text: string, isError = false) {
  return { content: [{ type: 'text' as const, text }], isError };
}

function baseAuditRecord(tool: string, op: string): Omit<AuditRecord, 'refusal' | 'error'> {
  return {
    ts: new Date().toISOString(),
    tool,
    op,
    argv: [],
    binPath: '',
    cwd: '',
    exitCode: null,
    signal: null,
    durationMs: 0,
    stdoutBytes: 0,
    stderrBytes: 0,
    stdoutTruncated: false,
    stderrTruncated: false,
    timedOut: false,
    confirm: false,
    dryRun: false,
  };
}

function refuse(
  ctx: CallToolContext,
  toolName: string,
  opId: string,
  refusal: AuditRefusal,
  message: string,
) {
  appendAudit(ctx.cwd, { ...baseAuditRecord(toolName, opId), cwd: ctx.cwd, refusal, error: message });
  return textResult(message, true);
}

async function handleCallTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: CallToolContext,
): Promise<ReturnType<typeof textResult>> {
  const tool = ctx.byName.get(toolName);
  if (!tool) {
    return refuse(ctx, toolName, 'unknown', 'unknown_tool', `unknown tool "${toolName}"`);
  }
  const op = tool.op;

  const parsed = tool.argsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path?.length ? issue.path.join('.') : '';
    const refusal: AuditRefusal =
      issue?.code === 'unrecognized_keys' ? 'undeclared_arg' : 'invalid_args';
    const fieldName =
      issue?.code === 'unrecognized_keys'
        ? ((issue as { keys?: string[] }).keys ?? [])[0] ?? path
        : path || '(root)';
    const message = `invalid argument "${fieldName}": ${issue?.message ?? 'validation failed'}`;
    return refuse(ctx, toolName, op.id, refusal, message);
  }

  const args = parsed.data as ToolArgs & Record<string, unknown>;
  const confirm = args[CONFIRM_ARG_KEY] === true;

  const resolvedPaths: Record<string, string | string[]> = {};
  try {
    for (const flag of op.flags) {
      if (flag.type !== 'path' || !flag.allow) continue;
      const raw = args[flag.argKey];
      if (raw === undefined) continue;
      resolvedPaths[flag.argKey] = Array.isArray(raw)
        ? raw.map((item) => resolveJailed(String(item), { roots: op.limits.cwd_jail, cwd: ctx.cwd }))
        : resolveJailed(String(raw), { roots: op.limits.cwd_jail, cwd: ctx.cwd });
    }
    for (const positional of op.positionals) {
      if (positional.type !== 'path') continue;
      const raw = args[positional.argKey];
      if (raw === undefined) continue;
      resolvedPaths[positional.argKey] = Array.isArray(raw)
        ? raw.map((item) => resolveJailed(String(item), { roots: op.limits.cwd_jail, cwd: ctx.cwd }))
        : resolveJailed(String(raw), { roots: op.limits.cwd_jail, cwd: ctx.cwd });
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return refuse(ctx, toolName, op.id, 'jail_violation', message);
  }

  if (op.confirm && !confirm) {
    if (op.dry_run) {
      return runAndAudit(ctx, toolName, op, args as ToolArgs, resolvedPaths, {
        dryRun: true,
        confirm: false,
        wrap: (output) => `${PREVIEW_HEADER}\n${output}\n\n${CONFIRM_HINT}`,
      });
    }
    return refuse(
      ctx,
      toolName,
      op.id,
      'confirm_required',
      `operation "${op.id}" requires confirm:true before it will execute`,
    );
  }

  return runAndAudit(ctx, toolName, op, args as ToolArgs, resolvedPaths, {
    dryRun: false,
    confirm,
    wrap: (output) => output,
  });
}

async function runAndAudit(
  ctx: CallToolContext,
  toolName: string,
  op: NormalizedOperation,
  args: ToolArgs,
  resolvedPaths: Record<string, string | string[]>,
  mode: { dryRun: boolean; confirm: boolean; wrap: (output: string) => string },
): Promise<ReturnType<typeof textResult>> {
  const stripped: ToolArgs = {};
  for (const [key, value] of Object.entries(args)) {
    if (key === CONFIRM_ARG_KEY) continue;
    stripped[key] = value as ArgValue | undefined;
  }

  const argv = buildArgv(op, stripped, { resolvedPaths, dryRun: mode.dryRun });

  const result = await execCapture({
    binPath: ctx.bin,
    argv,
    cwd: ctx.cwd,
    timeoutMs: op.limits.timeout_ms,
    maxOutputBytes: op.limits.max_output_bytes,
    envPassthrough: op.limits.env_passthrough,
  });

  appendAudit(ctx.cwd, {
    ts: new Date().toISOString(),
    tool: toolName,
    op: op.id,
    argv,
    binPath: result.binPath,
    cwd: result.cwd,
    exitCode: result.exitCode,
    signal: result.signal,
    durationMs: result.durationMs,
    stdoutBytes: result.stdoutBytes,
    stderrBytes: result.stderrBytes,
    stdoutTruncated: result.stdoutTruncated,
    stderrTruncated: result.stderrTruncated,
    timedOut: result.timedOut,
    confirm: mode.confirm,
    dryRun: mode.dryRun,
  });

  const parts = [result.stdout];
  if (result.stderr) parts.push(result.stderr);
  if (result.stdoutTruncated) parts.push('[stdout truncated]');
  if (result.stderrTruncated) parts.push('[stderr truncated]');
  if (result.timedOut) parts.push('[timed out]');
  const output = parts.join('\n').trim();

  const isError = result.exitCode !== 0;
  return textResult(mode.wrap(output), isError);
}

/** Label prefixed to dry-run previews returned in place of a mutation. */
export const PREVIEW_HEADER = '[dry-run preview]';

/** Appended to a preview so the agent knows how to proceed. */
export const CONFIRM_HINT = 'call again with confirm:true to execute';
