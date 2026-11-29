/**
 * Runtime security core: argv builder, path jail, exec, audit.
 *
 * Implementation: task T2.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { appendAudit, auditPath, readAudit, type AuditRecord } from '../src/audit/log.js';
import { ArgvError } from '../src/errors.js';
import { buildArgv, type ToolArgs } from '../src/runtime/argv.js';
import { execCapture } from '../src/runtime/exec.js';
import { isContained, resolveJailed } from '../src/runtime/jail.js';
import { redactString } from '../src/runtime/redact.js';
import { toArgKey } from '../src/spec/load.js';
import type { NormalizedFlag, NormalizedOperation, NormalizedPositional } from '../src/spec/schema.js';

const fixture = fileURLToPath(new URL('./fixtures/fake-cli.mjs', import.meta.url));

function flag(partial: Partial<NormalizedFlag> & Pick<NormalizedFlag, 'name' | 'type'>): NormalizedFlag {
  return {
    alias: undefined,
    arg_name: undefined,
    joiner: 'separate',
    allow: false,
    enum: undefined,
    min: undefined,
    max: undefined,
    pattern: undefined,
    repeatable: false,
    risk: [],
    description: undefined,
    argKey: toArgKey(partial.name),
    ...partial,
  };
}

function positional(
  partial: Partial<NormalizedPositional> & Pick<NormalizedPositional, 'name' | 'type'>,
): NormalizedPositional {
  return {
    required: false,
    variadic: false,
    enum: undefined,
    pattern: undefined,
    description: undefined,
    argKey: partial.name,
    ...partial,
  };
}

function op(partial: Partial<NormalizedOperation> & Pick<NormalizedOperation, 'id' | 'argv'>): NormalizedOperation {
  return {
    tool_name: partial.id,
    description: undefined,
    allow: true,
    risk: [],
    confirm: false,
    dry_run: undefined,
    end_of_flags: false,
    timeout_ms: undefined,
    max_output_bytes: undefined,
    cwd_jail: undefined,
    flags: [],
    positionals: [],
    help_excerpt: undefined,
    limits: {
      timeout_ms: 5_000,
      max_output_bytes: 100_000,
      cwd_jail: ['.'],
      env_passthrough: ['PATH', 'PATHEXT'],
    },
    yamlPath: `operations.${partial.id}`,
    ...partial,
  };
}

describe('buildArgv', () => {
  it('rejects a flag with allow: false', () => {
    const operation = op({
      id: 'log',
      argv: ['log'],
      flags: [flag({ name: '--max-count', type: 'integer', allow: false })],
    });
    expect(() => buildArgv(operation, { maxCount: 5 })).toThrow(ArgvError);
  });

  it('rejects an arg key not declared on the operation', () => {
    const operation = op({ id: 'log', argv: ['log'], flags: [] });
    expect(() => buildArgv(operation, { bogus: true } as ToolArgs)).toThrow(ArgvError);
  });

  it('emits a bare token for an allowed boolean flag', () => {
    const operation = op({
      id: 'log',
      argv: ['log'],
      flags: [flag({ name: '--oneline', type: 'boolean', allow: true })],
    });
    expect(buildArgv(operation, { oneline: true })).toEqual(['log', '--oneline']);
    expect(buildArgv(operation, { oneline: false })).toEqual(['log']);
  });

  it('emits a separate-joiner value flag as two tokens', () => {
    const operation = op({
      id: 'log',
      argv: ['log'],
      flags: [flag({ name: '--max-count', type: 'integer', allow: true, joiner: 'separate' })],
    });
    expect(buildArgv(operation, { maxCount: 20 })).toEqual(['log', '--max-count', '20']);
  });

  it('emits an equals-joiner value flag as one token', () => {
    const operation = op({
      id: 'log',
      argv: ['log'],
      flags: [flag({ name: '--max-count', type: 'integer', allow: true, joiner: 'equals' })],
    });
    expect(buildArgv(operation, { maxCount: 20 })).toEqual(['log', '--max-count=20']);
  });

  it('repeats a repeatable flag once per value', () => {
    const operation = op({
      id: 'log',
      argv: ['log'],
      flags: [flag({ name: '--exclude', type: 'string', allow: true, repeatable: true })],
    });
    expect(buildArgv(operation, { exclude: ['a', 'b'] })).toEqual([
      'log',
      '--exclude',
      'a',
      '--exclude',
      'b',
    ]);
  });

  it('appends variadic positionals last, after `--` when end_of_flags is set', () => {
    const operation = op({
      id: 'log',
      argv: ['log'],
      end_of_flags: true,
      flags: [flag({ name: '--oneline', type: 'boolean', allow: true })],
      positionals: [positional({ name: 'paths', type: 'string', variadic: true })],
    });
    expect(buildArgv(operation, { oneline: true, paths: ['a', 'b'] })).toEqual([
      'log',
      '--oneline',
      '--',
      'a',
      'b',
    ]);
  });

  it('resolves each variadic path positional to its own jail-resolved path, not a joined string', () => {
    const operation = op({
      id: 'log',
      argv: ['log'],
      end_of_flags: true,
      positionals: [positional({ name: 'paths', type: 'path', variadic: true })],
    });
    const cwd = process.cwd();
    const resolvedPaths = {
      paths: [join(cwd, 'a.txt'), join(cwd, 'b.txt')],
    };
    expect(buildArgv(operation, { paths: ['a.txt', 'b.txt'] }, { resolvedPaths })).toEqual([
      'log',
      '--',
      join(cwd, 'a.txt'),
      join(cwd, 'b.txt'),
    ]);
  });

  it('resolves each repeatable path flag value to its own jail-resolved path', () => {
    const operation = op({
      id: 'log',
      argv: ['log'],
      flags: [flag({ name: '--path', type: 'path', allow: true, repeatable: true })],
    });
    const cwd = process.cwd();
    const resolvedPaths = {
      path: [join(cwd, 'a.txt'), join(cwd, 'b.txt')],
    };
    expect(buildArgv(operation, { path: ['a.txt', 'b.txt'] }, { resolvedPaths })).toEqual([
      'log',
      '--path',
      join(cwd, 'a.txt'),
      '--path',
      join(cwd, 'b.txt'),
    ]);
  });

  it('carries a shell-metacharacter-laden value as a single literal argv token', () => {
    const operation = op({
      id: 'echo',
      argv: ['echo'],
      flags: [flag({ name: '--echo', type: 'string', allow: true })],
    });
    const argv = buildArgv(operation, { echo: 'a; rm -rf /' });
    expect(argv).toEqual(['echo', '--echo', 'a; rm -rf /']);
  });
});

describe('resolveJailed', () => {
  const cwd = process.cwd();

  it('rejects a `..` escape', () => {
    expect(() => resolveJailed('../x', { roots: ['.'], cwd })).toThrow();
  });

  it('rejects an outside absolute path', () => {
    const outside = join(tmpdir(), 'carabiner-outside-test');
    expect(() => resolveJailed(outside, { roots: ['.'], cwd })).toThrow();
  });

  it('rejects a foreign drive on win32', () => {
    expect(isContained('D:\\x\\y', 'C:\\x', 'win32')).toBe(false);
  });

  it('accepts an in-root relative path', () => {
    const resolved = resolveJailed('./sub/file.txt', { roots: ['.'], cwd });
    expect(resolved).toBe(join(cwd, 'sub', 'file.txt'));
  });
});

describe('execCapture', () => {
  it('returns the child exit code', async () => {
    const result = await execCapture({
      binPath: process.execPath,
      argv: [fixture, 'fail'],
      cwd: process.cwd(),
      timeoutMs: 5_000,
      maxOutputBytes: 100_000,
      envPassthrough: ['PATH'],
    });
    expect(result.exitCode).toBe(7);
  });

  it('truncates output over the byte cap', async () => {
    const result = await execCapture({
      binPath: process.execPath,
      argv: [fixture, 'big', '--bytes', '1048576'],
      cwd: process.cwd(),
      timeoutMs: 5_000,
      maxOutputBytes: 1_000,
      envPassthrough: ['PATH'],
    });
    expect(result.stdoutTruncated).toBe(true);
    expect(result.stdout.length).toBeLessThanOrEqual(1_000);
  });

  it('sets timedOut on a sleeping subcommand', async () => {
    const start = Date.now();
    const result = await execCapture({
      binPath: process.execPath,
      argv: [fixture, 'sleep', '--ms', '10000'],
      cwd: process.cwd(),
      timeoutMs: 300,
      maxOutputBytes: 100_000,
      envPassthrough: ['PATH'],
    });
    expect(result.timedOut).toBe(true);
    expect(Date.now() - start).toBeLessThan(1_500 + 300);
  });

  it('passes a shell-metachar argument through intact, unexecuted', async () => {
    const result = await execCapture({
      binPath: process.execPath,
      argv: [fixture, 'echo', '--echo', 'a; rm -rf /'],
      cwd: process.cwd(),
      timeoutMs: 5_000,
      maxOutputBytes: 100_000,
      envPassthrough: ['PATH'],
    });
    expect(result.stdout.trim()).toBe('a; rm -rf /');
    expect(result.exitCode).toBe(0);
  });

  it('redacts a secret-named env var from captured output', async () => {
    const result = await execCapture({
      binPath: process.execPath,
      argv: [fixture, 'env', '--name', 'MY_SECRET_TOKEN'],
      cwd: process.cwd(),
      timeoutMs: 5_000,
      maxOutputBytes: 100_000,
      envPassthrough: ['PATH', 'MY_SECRET_TOKEN'],
      env: { ...process.env, MY_SECRET_TOKEN: 'super-secret-value' },
    });
    expect(result.stdout).not.toContain('super-secret-value');
    expect(result.stdout).toContain('[REDACTED]');
  });
});

describe('audit log', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'carabiner-audit-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function record(overrides: Partial<AuditRecord> = {}): AuditRecord {
    return {
      ts: new Date().toISOString(),
      tool: 'fake_echo',
      op: 'echo',
      argv: ['echo', '--echo', 'hi'],
      binPath: fixture,
      cwd: dir,
      exitCode: 0,
      signal: null,
      durationMs: 5,
      stdoutBytes: 2,
      stderrBytes: 0,
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      confirm: false,
      dryRun: false,
      ...overrides,
    };
  }

  it('creates .carabiner/audit.jsonl and appends one parseable line per call', () => {
    expect(appendAudit(dir, record())).toBe(true);
    expect(appendAudit(dir, record({ op: 'status' }))).toBe(true);
    expect(existsSync(auditPath(dir))).toBe(true);

    const records = readAudit(dir);
    expect(records).toHaveLength(2);
    expect(records[0]!.op).toBe('echo');
    expect(records[1]!.op).toBe('status');
  });

  it('redacts an env secret found in a logged error message', () => {
    const secretEnv = { MY_SECRET_TOKEN: 'super-secret-value' };
    const message = `invocation failed near super-secret-value`;
    appendAudit(dir, record({ refusal: 'spawn_failed', error: redactString(message, secretEnv) }));

    const [entry] = readAudit(dir);
    expect(entry!.error).not.toContain('super-secret-value');
  });
});
