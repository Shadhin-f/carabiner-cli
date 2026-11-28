/**
 * Append-only JSONL audit log.
 *
 * One line per attempted invocation, including refusals that never spawned
 * anything (denied flag, missing `confirm`, jail violation) - the refusals are
 * the interesting half of the log. Writes are synchronous and append-mode so a
 * crashed server still leaves a complete trail.
 *
 * Implementation: task T2.
 */

import { NotImplementedError } from '../errors.js';

/** Directory created next to the serve cwd. Gitignored by default. */
export const AUDIT_DIR = '.carabiner';
export const AUDIT_FILENAME = 'audit.jsonl';

/** Why a call never reached `exec`. Absent on successful invocations. */
export type AuditRefusal =
  | 'denied_flag'
  | 'undeclared_arg'
  | 'invalid_args'
  | 'jail_violation'
  | 'confirm_required'
  | 'unknown_tool'
  | 'spawn_failed';

export interface AuditRecord {
  /** ISO-8601 timestamp. */
  ts: string;
  /** MCP tool name as called. */
  tool: string;
  /** Operation id from the spec. */
  op: string;
  /** Fully resolved tokens, post-allowlist. Empty on a pre-spawn refusal. */
  argv: readonly string[];
  binPath: string;
  cwd: string;
  exitCode: number | null;
  signal?: string | null;
  durationMs: number;
  stdoutBytes: number;
  stderrBytes: number;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  timedOut: boolean;
  /** Whether the caller passed `confirm: true`. */
  confirm: boolean;
  /** Whether the dry-run flag was injected. */
  dryRun: boolean;
  /** Redacted error message when the call was refused or spawn failed. */
  error?: string;
  refusal?: AuditRefusal;
}

/** Absolute path to the audit log for a given working directory. */
export function auditPath(_cwd: string): string {
  throw new NotImplementedError('auditPath', 'T2');
}

/**
 * Append one record, creating `.carabiner/` if needed.
 *
 * Audit failures must never break a tool call: on I/O error this warns to
 * stderr and returns false rather than throwing.
 */
export function appendAudit(_cwd: string, _record: AuditRecord): boolean {
  throw new NotImplementedError('appendAudit', 'T2');
}

/** Read the log back as parsed records. Test and `doctor` helper. */
export function readAudit(_cwd: string): AuditRecord[] {
  throw new NotImplementedError('readAudit', 'T2');
}
