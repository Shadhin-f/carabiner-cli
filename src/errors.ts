/**
 * Error taxonomy and process exit codes.
 *
 * Every failure an operator can cause (bad spec, shim binary, path escape,
 * disallowed flag) gets a distinct class carrying an actionable `fix` hint, so
 * the CLI can render "what went wrong + what to do" without string matching.
 */

/** Stable process exit codes. `carabiner --help` documents these. */
export const EXIT = {
  /** Success. */
  OK: 0,
  /** Generic runtime failure, or `doctor --strict` with critical findings. */
  ERROR: 1,
  /** Bad CLI usage (unknown command/flag, missing argument). */
  USAGE: 2,
  /** Spec missing, unparseable or schema-invalid. */
  SPEC: 3,
  /** Spec is valid but exposes no allowed operations to serve/emit. */
  NO_ALLOWED_OPS: 4,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** Base class: a failure we can explain to a human, with a suggested fix. */
export class CarabinerError extends Error {
  /** Short code for logs and tests, e.g. `E_SPEC`. */
  readonly code: string;
  /** One-line, imperative remediation hint. */
  readonly fix?: string;
  readonly exitCode: ExitCode;

  constructor(
    message: string,
    options: { code?: string; fix?: string; exitCode?: ExitCode; cause?: unknown } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code ?? 'E_CARABINER';
    this.fix = options.fix;
    this.exitCode = options.exitCode ?? EXIT.ERROR;
  }

  /** `message` plus an indented `fix:` line when one is available. */
  format(): string {
    return this.fix ? `${this.message}\n  fix: ${this.fix}` : this.message;
  }
}

/**
 * The spec is invalid. `path` is a YAML path into carabiner.yaml such as
 * `operations.push.flags[2].name` so the operator can jump straight to the line.
 */
export class SpecError extends CarabinerError {
  readonly path?: string;

  constructor(message: string, options: { path?: string; fix?: string; cause?: unknown } = {}) {
    super(options.path ? `${options.path}: ${message}` : message, {
      code: 'E_SPEC',
      fix: options.fix,
      exitCode: EXIT.SPEC,
      cause: options.cause,
    });
    this.path = options.path;
  }
}

/**
 * The resolved binary is a `.cmd`/`.bat`/`.ps1` shim (npm, gh on Windows).
 * Running it would require a shell, which is exactly what Carabiner refuses to do.
 */
export class ShimError extends CarabinerError {
  constructor(message: string, options: { fix?: string } = {}) {
    super(message, { code: 'E_SHIM', fix: options.fix, exitCode: EXIT.ERROR });
  }
}

/** The binary could not be found on PATH, or `bin_path` does not exist. */
export class BinNotFoundError extends CarabinerError {
  constructor(message: string, options: { fix?: string } = {}) {
    super(message, { code: 'E_BIN_NOT_FOUND', fix: options.fix, exitCode: EXIT.ERROR });
  }
}

/** A path-typed value resolved outside every configured `cwd_jail` root. */
export class JailError extends CarabinerError {
  constructor(message: string, options: { fix?: string } = {}) {
    super(message, { code: 'E_JAIL', fix: options.fix, exitCode: EXIT.ERROR });
  }
}

/**
 * Argument-to-argv mapping was refused: undeclared arg key, `allow:false` flag,
 * out-of-bounds value. These are enforcement failures, not user typos.
 */
export class ArgvError extends CarabinerError {
  readonly argKey?: string;

  constructor(message: string, options: { argKey?: string; fix?: string } = {}) {
    super(message, { code: 'E_ARGV', fix: options.fix, exitCode: EXIT.ERROR });
    this.argKey = options.argKey;
  }
}

/**
 * Placeholder thrown by base-layer stubs. Each carries the task id that owns the
 * implementation so an unfinished seam fails loudly instead of silently no-oping.
 */
export class NotImplementedError extends CarabinerError {
  constructor(what: string, task: string) {
    super(`${what} is not implemented yet`, {
      code: 'E_NOT_IMPLEMENTED',
      fix: `Implement ${what} (task ${task}).`,
    });
  }
}

/** True when `e` is one of our explainable errors. */
export function isCarabinerError(e: unknown): e is CarabinerError {
  return e instanceof CarabinerError;
}
