/**
 * Task T1: spec schema, loader and YAML writer.
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';

import { isCarabinerError, SpecError } from '../src/errors.js';
import { loadSpec, parseSpec } from '../src/spec/load.js';
import { stringifySpec } from '../src/spec/write.js';
import { SPEC_DEFAULTS } from '../src/spec/schema.js';

const VALID_FIXTURE = {
  version: 1 as const,
  bin: 'git',
  description: 'Expose read-only git inspection commands.',
  operations: {
    log: {
      description: 'Show commit history.',
      argv: ['log'],
      allow: true,
      flags: [
        { name: '--oneline', type: 'boolean' as const, allow: true },
        { name: '--max-count', type: 'integer' as const, min: 1, max: 100, allow: true },
      ],
      positionals: [{ name: 'path', type: 'path' as const, variadic: true }],
    },
    push: {
      argv: ['push'],
      allow: false,
      risk: ['mutates-remote-state'],
      flags: [{ name: '--force', type: 'boolean' as const, risk: ['destructive'] }],
    },
  },
};

describe('parseSpec: valid fixture', () => {
  it('loads with defaults applied', () => {
    const spec = parseSpec(VALID_FIXTURE);
    expect(spec.defaults.timeout_ms).toBe(SPEC_DEFAULTS.timeout_ms);
    expect(spec.defaults.max_output_bytes).toBe(SPEC_DEFAULTS.max_output_bytes);
    expect(spec.defaults.cwd_jail).toEqual(['.']);
    expect(spec.defaults.env_passthrough).toContain('PATHEXT');
  });

  it('derives tool names from bin + argv', () => {
    const spec = parseSpec(VALID_FIXTURE);
    const log = spec.operations.find((op) => op.id === 'log');
    const push = spec.operations.find((op) => op.id === 'push');
    expect(log?.tool_name).toBe('git_log');
    expect(push?.tool_name).toBe('git_push');
    expect(spec.byToolName.get('git_log')).toBe(log);
  });

  it('derives camelCase arg keys for flags and positionals', () => {
    const spec = parseSpec(VALID_FIXTURE);
    const log = spec.operations.find((op) => op.id === 'log')!;
    expect(log.flags.map((f) => f.argKey)).toEqual(['oneline', 'maxCount']);
    expect(log.positionals.map((p) => p.argKey)).toEqual(['path']);
  });

  it('merges operation-level limits over defaults', () => {
    const spec = parseSpec(VALID_FIXTURE);
    const log = spec.operations.find((op) => op.id === 'log')!;
    expect(log.limits).toEqual({
      timeout_ms: SPEC_DEFAULTS.timeout_ms,
      max_output_bytes: SPEC_DEFAULTS.max_output_bytes,
      cwd_jail: ['.'],
      env_passthrough: SPEC_DEFAULTS.env_passthrough,
    });
  });

  it('respects a per-operation limit override', () => {
    const spec = parseSpec({
      ...VALID_FIXTURE,
      operations: {
        ...VALID_FIXTURE.operations,
        log: { ...VALID_FIXTURE.operations.log, timeout_ms: 5000 },
      },
    });
    const log = spec.operations.find((op) => op.id === 'log')!;
    expect(log.limits.timeout_ms).toBe(5000);
    expect(log.limits.max_output_bytes).toBe(SPEC_DEFAULTS.max_output_bytes);
  });
});

describe('parseSpec: errors carry a yaml path and a fix hint', () => {
  function expectSpecError(fn: () => unknown): SpecError {
    try {
      fn();
    } catch (e) {
      expect(isCarabinerError(e)).toBe(true);
      expect(e).toBeInstanceOf(SpecError);
      return e as SpecError;
    }
    throw new Error('expected to throw');
  }

  it('rejects an unknown top-level key', () => {
    const err = expectSpecError(() => parseSpec({ ...VALID_FIXTURE, oops: true }));
    expect(err.path).toContain('oops');
    expect(err.fix).toBeTruthy();
  });

  it('rejects a bad version', () => {
    const err = expectSpecError(() => parseSpec({ ...VALID_FIXTURE, version: 2 }));
    expect(err.path).toBe('version');
    expect(err.fix).toBeTruthy();
  });

  it('rejects a duplicate derived tool_name', () => {
    const err = expectSpecError(() =>
      parseSpec({
        version: 1,
        bin: 'docker',
        operations: {
          composeUp: { argv: ['compose', 'up'], tool_name: 'docker_compose_up' },
          composeUp2: { argv: ['compose', 'up'], tool_name: 'docker_compose_up' },
        },
      }),
    );
    expect(err.path).toContain('tool_name');
    expect(err.fix).toBeTruthy();
  });

  it('rejects an enum flag with no enum list', () => {
    const err = expectSpecError(() =>
      parseSpec({
        version: 1,
        bin: 'git',
        operations: {
          log: {
            argv: ['log'],
            flags: [{ name: '--format', type: 'enum' }],
          },
        },
      }),
    );
    expect(err.path).toContain('operations.log.flags[0]');
    expect(err.fix).toBeTruthy();
  });

  it('rejects duplicate argument keys inside one operation', () => {
    const err = expectSpecError(() =>
      parseSpec({
        version: 1,
        bin: 'git',
        operations: {
          log: {
            argv: ['log'],
            flags: [
              { name: '--max-count', type: 'integer' },
              { name: '--maxCount', type: 'integer' },
            ],
          },
        },
      }),
    );
    expect(err.fix).toBeTruthy();
  });
});

describe('write.ts round-trip', () => {
  it('stringifySpec -> parseSpec deep-equals the original normalized spec', () => {
    const spec = parseSpec(VALID_FIXTURE);
    const yamlText = stringifySpec(spec);
    const reloaded = parseSpec(parseYaml(yamlText));
    expect(reloaded.operations).toEqual(spec.operations);
    expect(reloaded.defaults).toEqual(spec.defaults);
    expect(reloaded.bin).toBe(spec.bin);
  });

  it('emits explicit allow:false and risk comments', () => {
    const spec = parseSpec(VALID_FIXTURE);
    const yamlText = stringifySpec(spec);
    expect(yamlText).toContain('allow: false');
    expect(yamlText).toMatch(/# risk: mutates-remote-state/);
    expect(yamlText).toMatch(/# risk: destructive/);
  });

  it('preserves operation insertion order', () => {
    const spec = parseSpec(VALID_FIXTURE);
    const yamlText = stringifySpec(spec);
    expect(yamlText.indexOf('  log:')).toBeLessThan(yamlText.indexOf('  push:'));
  });
});

describe('loadSpec: filesystem', () => {
  it('reads, validates and normalizes a spec file from disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'carabiner-spec-'));
    const file = join(dir, 'carabiner.yaml');
    writeFileSync(file, stringifySpec(VALID_FIXTURE), 'utf8');

    const spec = loadSpec({ specPath: file });
    expect(spec.specPath).toBe(file);
    expect(spec.operations.map((op) => op.id)).toEqual(['log', 'push']);
  });

  it('throws SpecError when no spec file is found', () => {
    const dir = mkdtempSync(join(tmpdir(), 'carabiner-spec-'));
    expect(() => loadSpec({ cwd: dir })).toThrow(SpecError);
  });
});
