/**
 * Pure static checks over a normalized spec.
 *
 * Every check is a function of the spec alone - no spawning, no filesystem - so
 * `carabiner doctor` is safe to run in CI on an untrusted spec. Each finding
 * carries a YAML path, a plain-language message and a concrete fix.
 *
 * Checks only evaluate reachable surface: a denied operation or an unallowed
 * flag can carry any risk annotation without being flagged, because an agent
 * can never trigger it. Flagging unreachable surface would make the report
 * noisy enough that teams learn to ignore it.
 */

import type { NormalizedOperation, NormalizedSpec } from '../spec/schema.js';
import { allowedFlags, allowedOperations } from '../spec/schema.js';
import { riskCategories, worstSeverity } from '../probe/risk.js';
import { hasShellMetachar } from '../runtime/argv.js';
import { isUnboundedRoot } from '../runtime/jail.js';
import { isSecretName } from '../runtime/redact.js';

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

const MAX_REASONABLE_TIMEOUT_MS = 600_000;
const MAX_REASONABLE_OUTPUT_BYTES = 5 * 1024 * 1024;

/** Check 1: an allowed op or flag carrying risk annotations. */
export const checkAllowedRisk: Check = (spec) => {
  const findings: Finding[] = [];
  for (const op of allowedOperations(spec)) {
    if (op.risk.length > 0) {
      findings.push({
        id: CHECK_IDS.ALLOWED_RISK,
        severity: worstSeverity(op.risk) ?? 'warn',
        op: op.id,
        path: op.yamlPath,
        message: `operation "${op.id}" is allowed but is annotated risky: ${op.risk.join(', ')}`,
        fix: `Set operations.${op.id}.allow: false, or confirm the risk is acceptable and clear operations.${op.id}.risk.`,
      });
    }
    for (const [i, flag] of op.flags.entries()) {
      if (!flag.allow || flag.risk.length === 0) continue;
      findings.push({
        id: CHECK_IDS.ALLOWED_RISK,
        severity: worstSeverity(flag.risk) ?? 'warn',
        op: op.id,
        path: `${op.yamlPath}.flags[${i}]`,
        message: `flag "${flag.name}" on operation "${op.id}" is allowed but is annotated risky: ${flag.risk.join(', ')}`,
        fix: `Set operations.${op.id}.flags[${i}].allow: false (flag "${flag.name}"), or confirm the risk is acceptable and clear its risk.`,
      });
    }
  }
  return findings;
};

/** Combined risk reasons actually reachable through `op`: its own plus its allowed flags'. */
function reachableRiskReasons(op: NormalizedOperation): string[] {
  const reasons = [...op.risk];
  for (const flag of allowedFlags(op)) reasons.push(...flag.risk);
  return reasons;
}

/** Check 2: an allowed op that can mutate state but has no confirm or dry-run gate. */
export const checkUngatedMutation: Check = (spec) => {
  const findings: Finding[] = [];
  for (const op of allowedOperations(spec)) {
    if (op.confirm || op.dry_run) continue;
    const categories = riskCategories(reachableRiskReasons(op));
    const mutates = categories.includes('destructive') || categories.includes('write');
    if (!mutates) continue;
    findings.push({
      id: CHECK_IDS.UNGATED_MUTATION,
      severity: 'warn',
      op: op.id,
      path: op.yamlPath,
      message: `operation "${op.id}" can mutate state but has confirm: false and no dry_run mapping`,
      fix: `Set operations.${op.id}.confirm: true, or add an operations.${op.id}.dry_run mapping to a safe preview flag.`,
    });
  }
  return findings;
};

/** Check 3: a reachable string/path flag with no `pattern` or `enum` bound. */
export const checkUnboundedValue: Check = (spec) => {
  const findings: Finding[] = [];
  for (const op of allowedOperations(spec)) {
    for (const [i, flag] of op.flags.entries()) {
      if (!flag.allow) continue;
      if (flag.type !== 'string' && flag.type !== 'path') continue;
      if (flag.pattern || flag.enum) continue;
      findings.push({
        id: CHECK_IDS.UNBOUNDED_VALUE,
        severity: 'warn',
        op: op.id,
        path: `${op.yamlPath}.flags[${i}]`,
        message: `flag "${flag.name}" on operation "${op.id}" accepts an unbounded ${flag.type} value`,
        fix: `Add a pattern: regex (or enum: list) to operations.${op.id}.flags[${i}] constraining "${flag.name}".`,
      });
    }
  }
  return findings;
};

/** Check 4: a literal token authored as if a shell would interpret it. Carabiner never spawns one. */
export const checkShellMetachar: Check = (spec) => {
  const findings: Finding[] = [];
  for (const op of allowedOperations(spec)) {
    for (const [i, token] of op.argv.entries()) {
      if (!hasShellMetachar(token)) continue;
      findings.push({
        id: CHECK_IDS.SHELL_METACHAR,
        severity: 'critical',
        op: op.id,
        path: `${op.yamlPath}.argv[${i}]`,
        message: `operations.${op.id}.argv[${i}] ("${token}") contains a shell metacharacter; Carabiner spawns argv arrays directly, it never interprets one`,
        fix: `Rewrite operations.${op.id}.argv[${i}] as the literal argument the binary expects, with no shell syntax.`,
      });
    }
    if (op.dry_run && hasShellMetachar(op.dry_run.flag)) {
      findings.push({
        id: CHECK_IDS.SHELL_METACHAR,
        severity: 'critical',
        op: op.id,
        path: `${op.yamlPath}.dry_run.flag`,
        message: `operations.${op.id}.dry_run.flag ("${op.dry_run.flag}") contains a shell metacharacter`,
        fix: `Rewrite operations.${op.id}.dry_run.flag as the literal flag the binary expects, with no shell syntax.`,
      });
    }
  }
  return findings;
};

/** Check 5: a jail root that is a filesystem root, bare drive or home-dir shorthand. */
export const checkUnboundedJail: Check = (spec) => {
  const findings: Finding[] = [];
  for (const [i, root] of spec.defaults.cwd_jail.entries()) {
    if (!isUnboundedRoot(root)) continue;
    findings.push({
      id: CHECK_IDS.UNBOUNDED_JAIL,
      severity: 'critical',
      path: `defaults.cwd_jail[${i}]`,
      message: `defaults.cwd_jail[${i}] ("${root}") is unbounded and jails path args to an entire filesystem root`,
      fix: `Replace defaults.cwd_jail[${i}] with a specific project-relative directory such as "."`,
    });
  }
  for (const op of allowedOperations(spec)) {
    if (!op.cwd_jail) continue;
    for (const [i, root] of op.cwd_jail.entries()) {
      if (!isUnboundedRoot(root)) continue;
      findings.push({
        id: CHECK_IDS.UNBOUNDED_JAIL,
        severity: 'critical',
        op: op.id,
        path: `${op.yamlPath}.cwd_jail[${i}]`,
        message: `operations.${op.id}.cwd_jail[${i}] ("${root}") is unbounded and jails path args to an entire filesystem root`,
        fix: `Replace operations.${op.id}.cwd_jail[${i}] with a specific project-relative directory such as "."`,
      });
    }
  }
  return findings;
};

/** Check 6: `env_passthrough` includes a secret-looking variable name. */
export const checkSecretEnv: Check = (spec) => {
  const findings: Finding[] = [];
  for (const [i, name] of spec.defaults.env_passthrough.entries()) {
    if (!isSecretName(name)) continue;
    findings.push({
      id: CHECK_IDS.SECRET_ENV,
      severity: 'critical',
      path: `defaults.env_passthrough[${i}]`,
      message: `defaults.env_passthrough[${i}] ("${name}") looks like a credential and would be handed to every child process`,
      fix: `Remove "${name}" from defaults.env_passthrough; if the binary needs it, pass it through a dedicated, narrowly-scoped mechanism instead.`,
    });
  }
  return findings;
};

/** Check 7: absurd or missing timeout/output limits. */
export const checkLimits: Check = (spec) => {
  const findings: Finding[] = [];

  const checkTimeout = (ms: number, path: string): void => {
    if (ms > 0 && ms <= MAX_REASONABLE_TIMEOUT_MS) return;
    findings.push({
      id: CHECK_IDS.LIMITS,
      severity: 'warn',
      path,
      message: `${path} (${ms}ms) is outside a reasonable range (1-${MAX_REASONABLE_TIMEOUT_MS}ms)`,
      fix: `Set ${path} to a positive value no greater than ${MAX_REASONABLE_TIMEOUT_MS} (10 minutes).`,
    });
  };
  const checkOutputBytes = (bytes: number, path: string): void => {
    if (bytes <= MAX_REASONABLE_OUTPUT_BYTES) return;
    findings.push({
      id: CHECK_IDS.LIMITS,
      severity: 'warn',
      path,
      message: `${path} (${bytes} bytes) exceeds ${MAX_REASONABLE_OUTPUT_BYTES} bytes (5MB)`,
      fix: `Lower ${path} to ${MAX_REASONABLE_OUTPUT_BYTES} bytes or less.`,
    });
  };

  checkTimeout(spec.defaults.timeout_ms, 'defaults.timeout_ms');
  checkOutputBytes(spec.defaults.max_output_bytes, 'defaults.max_output_bytes');

  for (const op of allowedOperations(spec)) {
    if (op.timeout_ms !== undefined) checkTimeout(op.timeout_ms, `${op.yamlPath}.timeout_ms`);
    if (op.max_output_bytes !== undefined) {
      checkOutputBytes(op.max_output_bytes, `${op.yamlPath}.max_output_bytes`);
    }
  }
  return findings;
};

/** Check 8: an allowed op with an empty argv prefix exposes the bare binary. */
export const checkBareBinary: Check = (spec) => {
  const findings: Finding[] = [];
  for (const op of allowedOperations(spec)) {
    if (op.argv.length > 0) continue;
    findings.push({
      id: CHECK_IDS.BARE_BINARY,
      severity: 'critical',
      op: op.id,
      path: `${op.yamlPath}.argv`,
      message: `operation "${op.id}" has an empty argv prefix and exposes the bare binary, i.e. every subcommand`,
      fix: `Set operations.${op.id}.argv to the specific subcommand this tool should run, e.g. ["log"].`,
    });
  }
  return findings;
};

/** Check 9: informational count of allowed vs total operations. */
export const checkSurfaceSummary: Check = (spec) => {
  const total = spec.operations.length;
  const allowed = allowedOperations(spec).length;
  return [
    {
      id: CHECK_IDS.SURFACE_SUMMARY,
      severity: 'info',
      message: `${allowed} of ${total} operation(s) allowed`,
      fix: 'Review operations.*.allow for anything exposed that should not be.',
    },
  ];
};

/** All checks, run in this order by `runChecks`. */
export const CHECKS: readonly Check[] = [
  checkAllowedRisk,
  checkUngatedMutation,
  checkUnboundedValue,
  checkShellMetachar,
  checkUnboundedJail,
  checkSecretEnv,
  checkLimits,
  checkBareBinary,
  checkSurfaceSummary,
];

/** Run every check and return the flattened findings. */
export function runChecks(spec: NormalizedSpec): Finding[] {
  return CHECKS.flatMap((check) => check(spec));
}
