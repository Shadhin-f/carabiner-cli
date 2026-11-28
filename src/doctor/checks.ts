/**
 * Pure static checks over a normalized spec.
 *
 * Every check is a function of the spec alone - no spawning, no filesystem - so
 * `carabiner doctor` is safe to run in CI on an untrusted spec. Each finding
 * carries a YAML path, a plain-language message and a concrete fix.
 *
 * Implementation: task T5.
 */

import { NotImplementedError } from '../errors.js';
import type { NormalizedSpec } from '../spec/schema.js';

export type Severity = 'critical' | 'warn' | 'info';

/** Stable ids so teams can grep or suppress a specific check. */
export const CHECK_IDS = {
  /** An allowed op or flag carries risk annotations. */
  ALLOWED_RISK: 'allowed-risk',
  /** An allowed mutating op with neither `confirm` nor a dry-run mapping. */
  UNGATED_MUTATION: 'ungated-mutation',
  /** A string/path flag with no `pattern` and no `enum`. */
  UNBOUNDED_VALUE: 'unbounded-value',
  /** A literal argv token authored as if a shell would interpret it. */
  SHELL_METACHAR: 'shell-metachar',
  /** A jail root that is a filesystem root, bare drive or `~`. */
  UNBOUNDED_JAIL: 'unbounded-jail',
  /** `env_passthrough` includes a secret-looking variable name. */
  SECRET_ENV: 'secret-env',
  /** Absurd or missing limits. */
  LIMITS: 'limits',
  /** An op with an empty argv prefix, exposing the bare binary. */
  BARE_BINARY: 'bare-binary',
  /** Informational allowed-vs-total count. */
  SURFACE_SUMMARY: 'surface-summary',
} as const;

export type CheckId = (typeof CHECK_IDS)[keyof typeof CHECK_IDS];

export interface Finding {
  readonly id: CheckId;
  readonly severity: Severity;
  /** Operation id, when the finding is scoped to one. */
  readonly op?: string;
  /** YAML path, e.g. `operations.push.flags[2]`. */
  readonly path?: string;
  readonly message: string;
  /** Imperative remediation. */
  readonly fix: string;
}

/** A single check. Returns zero or more findings. */
export type Check = (spec: NormalizedSpec) => Finding[];

/** All checks, run in this order by `runChecks`. */
export const CHECKS: readonly Check[] = [];

/** Run every check and return the flattened findings. */
export function runChecks(_spec: NormalizedSpec): Finding[] {
  throw new NotImplementedError('runChecks', 'T5');
}
