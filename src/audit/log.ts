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

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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
export function auditPath(cwd: string): string {
  return join(cwd, AUDIT_DIR, AUDIT_FILENAME);
}

/**
 * Append one record, creating `.carabiner/` if needed.
 *
 * Audit failures must never break a tool call: on I/O error this warns to
 * stderr and returns false rather than throwing.
 */
export function appendAudit(cwd: string, record: AuditRecord): boolean {
  try {
    const dir = join(cwd, AUDIT_DIR);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    appendFileSync(auditPath(cwd), `${JSON.stringify(record)}\n`, 'utf8');
    return true;
  } catch (cause) {
    process.stderr.write(`warning: failed to write audit log: ${String(cause)}\n`);
    return false;
  }
}

/** Read the log back as parsed records. Test and `doctor` helper. */
export function readAudit(cwd: string): AuditRecord[] {
  const path = auditPath(cwd);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as AuditRecord);
}
