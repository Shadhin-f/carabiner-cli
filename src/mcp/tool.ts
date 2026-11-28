/**
 * Turn an allowed operation into an MCP tool definition.
 *
 * Two artifacts come out of one operation: a zod schema used to validate the
 * incoming arguments, and a JSON Schema advertised to the client. The JSON
 * Schema is hand-rolled rather than derived by a library because we only ever
 * emit five value types, and a tiny converter is easier to audit than a
 * dependency that might widen the surface.
 *
 * Descriptions are assembled purely from spec text. `ANTHROPIC_API_KEY` is
 * optional enrichment; absent (the default) nothing here touches the network.
 *
 * Implementation: task T4.
 */

import { NotImplementedError } from '../errors.js';
import type { NormalizedOperation } from '../spec/schema.js';
import type { ZodType } from 'zod';

/** The property name reserved for confirm gating. Never a flag's arg key. */
export const CONFIRM_ARG_KEY = 'confirm';

export const CONFIRM_DESCRIPTION = 'must be true to execute';

/** Minimal JSON Schema subset we emit. */
export interface JsonSchemaProperty {
  type: 'string' | 'integer' | 'boolean' | 'array';
  description?: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  pattern?: string;
  items?: JsonSchemaProperty;
}

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties: false;
}

export interface ToolDefinition {
  /** `op.tool_name`, already sanitized by the loader. */
  readonly name: string;
  /** Built from spec text; embeds the exact argv prefix so the agent sees it. */
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  /** Validator for incoming arguments. `.strict()`, so unknown keys are refused. */
  readonly argsSchema: ZodType;
  readonly op: NormalizedOperation;
}

/** Build the tool definition for one allowed operation. */
export function opToTool(_op: NormalizedOperation, _bin: string): ToolDefinition {
  throw new NotImplementedError('opToTool', 'T4');
}

/** The `.strict()` zod object validating one operation's arguments. */
export function opArgsSchema(_op: NormalizedOperation): ZodType {
  throw new NotImplementedError('opArgsSchema', 'T4');
}

/** JSON Schema mirroring `opArgsSchema`. */
export function opJsonSchema(_op: NormalizedOperation): JsonSchemaObject {
  throw new NotImplementedError('opJsonSchema', 'T4');
}

/** Human-facing tool description: purpose, argv prefix, confirm/dry-run notes. */
export function describeOp(_op: NormalizedOperation, _bin: string): string {
  throw new NotImplementedError('describeOp', 'T4');
}

/** Coerce an arbitrary string into the MCP tool-name charset. */
export function sanitizeToolName(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
}
