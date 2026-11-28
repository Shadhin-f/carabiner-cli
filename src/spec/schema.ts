/**
 * The carabiner.yaml contract.
 *
 * Two layers live here on purpose:
 *   - `SpecSchema` / `Spec`  - exactly what a human writes in YAML, defaults applied.
 *   - `NormalizedSpec`       - what every consumer (serve/doctor/emit) actually reads,
 *                              after `spec/load.ts` derives tool names, camelCase arg
 *                              keys and effective per-operation limits.
 *
 * Nothing outside this file should re-describe the file format.
 */

import { z } from 'zod';

/** Only version 1 exists. Bumping it is a breaking change to the file format. */
export const SPEC_VERSION = 1 as const;

/** MCP tool names and derived identifiers must match this. */
export const TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/** Defaults for `defaults:` when the key is absent. */
export const SPEC_DEFAULTS = {
  timeout_ms: 15_000,
  max_output_bytes: 100_000,
  cwd_jail: ['.'],
  env_passthrough: ['PATH', 'PATHEXT', 'SystemRoot', 'HOME', 'USERPROFILE'],
} as const;

/** How a value flag joins its value: `--max-count 20` vs `--max-count=20`. */
export const JoinerSchema = z.enum(['separate', 'equals']);
export type Joiner = z.infer<typeof JoinerSchema>;

export const FlagTypeSchema = z.enum(['boolean', 'string', 'integer', 'enum', 'path']);
export type FlagType = z.infer<typeof FlagTypeSchema>;

export const PositionalTypeSchema = z.enum(['string', 'integer', 'path', 'enum']);
export type PositionalType = z.infer<typeof PositionalTypeSchema>;

/**
 * `preview`  - an unconfirmed call returns the CLI's own dry-run output instead.
 * `required` - the dry-run flag is always appended; the op can never mutate.
 */
export const DryRunModeSchema = z.enum(['preview', 'required']);
export type DryRunMode = z.infer<typeof DryRunModeSchema>;

export const DryRunSchema = z
  .object({
    /** Long-form flag understood by the wrapped CLI, e.g. `--dry-run`. */
    flag: z.string().min(1),
    mode: DryRunModeSchema.default('preview'),
  })
  .strict();
export type DryRun = z.infer<typeof DryRunSchema>;

/** A single flag the agent may set, by name. Agents never pass flag strings. */
export const FlagSchema = z
  .object({
    /** Long form including dashes, e.g. `--max-count`. Emitted into argv verbatim. */
    name: z.string().min(2),
    /** Optional short form, e.g. `-n`. Informational: argv always uses `name`. */
    alias: z.string().min(2).optional(),
    type: FlagTypeSchema,
    /** Metavar from `--help`, for docs only, e.g. `<n>`. */
    arg_name: z.string().optional(),
    joiner: JoinerSchema.default('separate'),
    /** Default-deny: a flag is unusable until someone flips this. */
    allow: z.boolean().default(false),
    /** Allowed values when `type: enum`. */
    enum: z.array(z.string().min(1)).nonempty().optional(),
    /** Inclusive bounds for `type: integer`. */
    min: z.number().int().optional(),
    max: z.number().int().optional(),
    /** Regex source constraining `string` / `path` values. */
    pattern: z.string().min(1).optional(),
    /** When true the agent may pass an array and the flag repeats once per value. */
    repeatable: z.boolean().default(false),
    /** Risk reasons from `probe/risk.ts`; `doctor` escalates these when allowed. */
    risk: z.array(z.string()).default([]),
    description: z.string().optional(),
  })
  .strict()
  .superRefine((flag, ctx) => {
    if (flag.type === 'enum' && !flag.enum) {
      ctx.addIssue({
        code: 'custom',
        path: ['enum'],
        message: 'a flag of type "enum" requires a non-empty `enum:` list',
      });
    }
  });
export type Flag = z.infer<typeof FlagSchema>;

/** A positional argument, appended after flags in declaration order. */
export const PositionalSchema = z
  .object({
    /** Human name; also the source of the agent-facing arg key. */
    name: z.string().min(1),
    type: PositionalTypeSchema,
    required: z.boolean().default(false),
    /** Collects the remaining values. Only the last positional may be variadic. */
    variadic: z.boolean().default(false),
    enum: z.array(z.string().min(1)).nonempty().optional(),
    pattern: z.string().min(1).optional(),
    description: z.string().optional(),
  })
  .strict()
  .superRefine((positional, ctx) => {
    if (positional.type === 'enum' && !positional.enum) {
      ctx.addIssue({
        code: 'custom',
        path: ['enum'],
        message: 'a positional of type "enum" requires a non-empty `enum:` list',
      });
    }
  });
export type Positional = z.infer<typeof PositionalSchema>;

/** One exposed CLI operation: a fixed argv prefix plus the args that may follow it. */
export const OperationSchema = z
  .object({
    /** Overrides the derived MCP tool name. */
    tool_name: z.string().regex(TOOL_NAME_RE).optional(),
    description: z.string().optional(),
    /** Fixed subcommand prefix, e.g. `['log']`. Literals only, never agent input. */
    argv: z.array(z.string()),
    /** Default-deny: omitted means the operation is not exposed. */
    allow: z.boolean().default(false),
    risk: z.array(z.string()).default([]),
    /** Require an explicit `confirm: true` from the caller before executing. */
    confirm: z.boolean().default(false),
    dry_run: DryRunSchema.optional(),
    /** Emit `--` before positionals so values can never be read as flags. */
    end_of_flags: z.boolean().default(false),
    /** Per-operation overrides of `defaults`. */
    timeout_ms: z.number().int().positive().optional(),
    max_output_bytes: z.number().int().positive().optional(),
    cwd_jail: z.array(z.string().min(1)).optional(),
    flags: z.array(FlagSchema).default([]),
    positionals: z.array(PositionalSchema).default([]),
    /** Truncated `--help` text captured by `probe`, kept for human review. */
    help_excerpt: z.string().optional(),
  })
  .strict();
export type Operation = z.infer<typeof OperationSchema>;

export const DefaultsSchema = z
  .object({
    timeout_ms: z.number().int().positive().default(SPEC_DEFAULTS.timeout_ms),
    max_output_bytes: z.number().int().positive().default(SPEC_DEFAULTS.max_output_bytes),
    /** Roots that path-typed values must resolve inside, relative to the serve cwd. */
    cwd_jail: z.array(z.string().min(1)).default([...SPEC_DEFAULTS.cwd_jail]),
    /** Only these env var names reach the child process. */
    env_passthrough: z.array(z.string().min(1)).default([...SPEC_DEFAULTS.env_passthrough]),
  })
  .strict();
export type Defaults = z.infer<typeof DefaultsSchema>;

export const SpecSchema = z
  .object({
    version: z.literal(SPEC_VERSION),
    /** Binary name as typed on the command line, e.g. `git`. */
    bin: z.string().min(1),
    /** Absolute path escape hatch, required when `bin` resolves to a shim. */
    bin_path: z.string().min(1).optional(),
    description: z.string().optional(),
    defaults: DefaultsSchema.prefault({}),
    /** Keyed by operation id (the YAML path segment used in error messages). */
    operations: z.record(z.string().min(1), OperationSchema).default({}),
  })
  .strict();
export type Spec = z.infer<typeof SpecSchema>;

/** Input shapes before zod defaults are applied - what `write.ts` may be handed. */
export type SpecInput = z.input<typeof SpecSchema>;
export type OperationInput = z.input<typeof OperationSchema>;
export type FlagInput = z.input<typeof FlagSchema>;
export type PositionalInput = z.input<typeof PositionalSchema>;

/* ------------------------------------------------------------------ *
 * Normalized view: the only shape serve / doctor / emit should touch.
 * ------------------------------------------------------------------ */

/** A flag plus the camelCase key agents actually send (`--max-count` -> `maxCount`). */
export interface NormalizedFlag extends Flag {
  readonly argKey: string;
}

export interface NormalizedPositional extends Positional {
  readonly argKey: string;
}

/** Limits after merging operation overrides over `defaults`. */
export interface EffectiveLimits {
  readonly timeout_ms: number;
  readonly max_output_bytes: number;
  readonly cwd_jail: readonly string[];
  readonly env_passthrough: readonly string[];
}

export interface NormalizedOperation
  extends Omit<Operation, 'flags' | 'positionals' | 'tool_name'> {
  /** The key under `operations:`; used verbatim in YAML paths and audit records. */
  readonly id: string;
  /** Always present after normalization. */
  readonly tool_name: string;
  readonly flags: readonly NormalizedFlag[];
  readonly positionals: readonly NormalizedPositional[];
  readonly limits: EffectiveLimits;
  /** YAML path of this operation, e.g. `operations.log`. */
  readonly yamlPath: string;
}

export interface NormalizedSpec extends Omit<Spec, 'operations'> {
  /** Operations in YAML insertion order. */
  readonly operations: readonly NormalizedOperation[];
  /** Lookup by MCP tool name. */
  readonly byToolName: ReadonlyMap<string, NormalizedOperation>;
  /** Absolute path the spec was read from, when it came from disk. */
  readonly specPath?: string;
}

/** Operations an agent can actually call. */
export function allowedOperations(spec: NormalizedSpec): readonly NormalizedOperation[] {
  return spec.operations.filter((op) => op.allow);
}

/** Flags an agent can actually set on `op`. */
export function allowedFlags(op: NormalizedOperation): readonly NormalizedFlag[] {
  return op.flags.filter((f) => f.allow);
}
