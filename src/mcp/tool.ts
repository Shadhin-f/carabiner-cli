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

import { z, type ZodType } from 'zod';
import type { Flag, NormalizedFlag, NormalizedOperation, NormalizedPositional, Positional } from '../spec/schema.js';
import { allowedFlags } from '../spec/schema.js';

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
export function opToTool(op: NormalizedOperation, bin: string): ToolDefinition {
  return {
    name: op.tool_name,
    description: describeOp(op, bin),
    inputSchema: opJsonSchema(op),
    argsSchema: opArgsSchema(op),
    op,
  };
}

/** The `.strict()` zod object validating one operation's arguments. */
export function opArgsSchema(op: NormalizedOperation): ZodType {
  const shape: Record<string, ZodType> = {};

  for (const flag of allowedFlags(op)) {
    shape[flag.argKey] = withMultiplicity(flag, scalarZod(flag));
  }

  for (const positional of op.positionals) {
    let type = withMultiplicity(positional, scalarZod(positional));
    if (!positional.required) type = type.optional();
    shape[positional.argKey] = type;
  }

  if (op.confirm) {
    shape[CONFIRM_ARG_KEY] = z.boolean().optional();
  }

  return z.object(shape).strict();
}

/** JSON Schema mirroring `opArgsSchema`. */
export function opJsonSchema(op: NormalizedOperation): JsonSchemaObject {
  const properties: Record<string, JsonSchemaProperty> = {};
  const required: string[] = [];

  for (const flag of allowedFlags(op)) {
    properties[flag.argKey] = withMultiplicitySchema(flag, scalarJsonSchema(flag));
  }

  for (const positional of op.positionals) {
    properties[positional.argKey] = withMultiplicitySchema(positional, scalarJsonSchema(positional));
    if (positional.required) required.push(positional.argKey);
  }

  if (op.confirm) {
    properties[CONFIRM_ARG_KEY] = { type: 'boolean', description: CONFIRM_DESCRIPTION };
  }

  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

/** Human-facing tool description: purpose, argv prefix, confirm/dry-run notes. */
export function describeOp(op: NormalizedOperation, bin: string): string {
  const lines: string[] = [];
  const argvPrefix = [bin, ...op.argv].join(' ');
  lines.push(op.description ? `${op.description} (runs \`${argvPrefix}\`).` : `Runs \`${argvPrefix}\`.`);

  for (const flag of allowedFlags(op)) {
    lines.push(`- ${flag.argKey}: ${flag.name}${flag.description ? ` - ${flag.description}` : ''}`);
  }
  for (const positional of op.positionals) {
    lines.push(
      `- ${positional.argKey}: positional${positional.required ? '' : ' (optional)'}${
        positional.description ? ` - ${positional.description}` : ''
      }`,
    );
  }

  if (op.confirm) {
    if (op.dry_run) {
      lines.push(
        `Mutating: without confirm:true this returns a dry-run preview (${op.dry_run.flag}); call again with confirm:true to execute.`,
      );
    } else {
      lines.push('Mutating: requires confirm:true to execute, otherwise the call is refused.');
    }
  }

  return lines.join('\n');
}

/** Base zod type for one flag or positional's scalar value, before array wrapping. */
function scalarZod(field: NormalizedFlag | NormalizedPositional): ZodType {
  switch (field.type) {
    case 'boolean':
      return z.boolean();
    case 'integer': {
      let schema = z.number().int();
      if ('min' in field && field.min !== undefined) schema = schema.min(field.min);
      if ('max' in field && field.max !== undefined) schema = schema.max(field.max);
      return schema;
    }
    case 'enum':
      return z.enum(field.enum as [string, ...string[]]);
    case 'string':
    case 'path': {
      let schema = z.string();
      if (field.pattern !== undefined) schema = schema.regex(new RegExp(field.pattern));
      return schema;
    }
    default:
      return z.string();
  }
}

/** Wrap a scalar zod type in an array when the field repeats, and make it optional. */
function withMultiplicity(field: NormalizedFlag | NormalizedPositional, scalar: ZodType): ZodType {
  const repeats = 'repeatable' in field ? field.repeatable : 'variadic' in field ? field.variadic : false;
  const type = repeats ? z.array(scalar) : scalar;
  return type.optional();
}

/** JSON Schema mirror of `scalarZod` for one flag or positional. */
function scalarJsonSchema(field: Flag | Positional): JsonSchemaProperty {
  const description = field.description ?? (field as Flag).arg_name;
  switch (field.type) {
    case 'boolean':
      return { type: 'boolean', description };
    case 'integer':
      return {
        type: 'integer',
        description,
        ...('min' in field && field.min !== undefined ? { minimum: field.min } : {}),
        ...('max' in field && field.max !== undefined ? { maximum: field.max } : {}),
      };
    case 'enum':
      return { type: 'string', description, enum: field.enum };
    case 'string':
    case 'path':
      return {
        type: 'string',
        description,
        ...(field.pattern !== undefined ? { pattern: field.pattern } : {}),
      };
    default:
      return { type: 'string', description };
  }
}

/** JSON Schema mirror of `withMultiplicity`. */
function withMultiplicitySchema(
  field: NormalizedFlag | NormalizedPositional,
  scalar: JsonSchemaProperty,
): JsonSchemaProperty {
  const repeats = 'repeatable' in field ? field.repeatable : 'variadic' in field ? field.variadic : false;
  return repeats ? { type: 'array', description: scalar.description, items: scalar } : scalar;
}

/** Coerce an arbitrary string into the MCP tool-name charset. */
export function sanitizeToolName(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
}
