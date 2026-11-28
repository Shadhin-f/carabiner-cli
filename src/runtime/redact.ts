/**
 * Secret redaction over environment values and captured child output.
 *
 * Two complementary strategies: substitute the literal values of env vars whose
 * *name* looks secret, and match well-known token shapes directly. Redaction
 * runs before anything reaches the audit log, MCP responses or stderr.
 *
 * Implementation: task T2.
 */

/** Replacement placeholder written in place of every secret. */
export const REDACTED = '[REDACTED]';

/** Env var names whose values are substituted out of any captured text. */
export const SECRET_NAME_RE = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL/i;

/** Token shapes redacted regardless of whether we know the variable name. */
export const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /sk-ant-[\w-]+/g,
  /ghp_\w+/g,
  /AKIA[0-9A-Z]{16}/g,
  /Bearer [\w.-]+/g,
];

/** Values shorter than this are too common to substitute safely. */
export const MIN_SECRET_VALUE_LENGTH = 6;

/**
 * Redact `s`, substituting secret-looking values found in `env` plus any
 * `SECRET_VALUE_PATTERNS` hits.
 */
export function redactString(s: string, env: NodeJS.ProcessEnv = process.env): string {
  let result = s;
  for (const value of secretValues(env)) {
    result = result.split(value).join(REDACTED);
  }
  for (const pattern of SECRET_VALUE_PATTERNS) {
    result = result.replace(pattern, REDACTED);
  }
  return result;
}

/** True when an env var *name* looks like it holds a secret. */
export function isSecretName(name: string): boolean {
  return SECRET_NAME_RE.test(name);
}

/** Env values worth substituting: secret-named and long enough to be distinctive. */
export function secretValues(env: NodeJS.ProcessEnv = process.env): string[] {
  const values: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (value && isSecretName(name) && value.length >= MIN_SECRET_VALUE_LENGTH) {
      values.push(value);
    }
  }
  // Longest first so a secret that is a substring of another is not partially masked.
  return values.sort((a, b) => b.length - a.length);
}
