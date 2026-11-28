/**
 * Base-layer smoke checks.
 *
 * These cover the contracts the rest of the implementation is written against:
 * the spec schema and its default-deny posture, the shared naming rules, the
 * CLI's exit-code mapping, and the single-spawn-site architecture invariant.
 * Feature suites live alongside this file as each task lands.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { main } from '../src/cli.js';
import { EXIT } from '../src/errors.js';
import { hasShellMetachar } from '../src/runtime/argv.js';
import { isUnboundedRoot } from '../src/runtime/jail.js';
import { isSecretName } from '../src/runtime/redact.js';
import { scoreFindings } from '../src/doctor/report.js';
import { toPosixPath } from '../src/emit/mcp-json.js';
import { sanitizeToolName } from '../src/mcp/tool.js';
import { deriveToolName, toArgKey } from '../src/spec/load.js';
import {
  SPEC_DEFAULTS,
  SpecSchema,
  allowedFlags,
  allowedOperations,
  type NormalizedOperation,
  type NormalizedSpec,
} from '../src/spec/schema.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/** A minimal, realistic spec: one read-only operation with one allowed flag. */
const MINIMAL_SPEC = {
  version: 1 as const,
  bin: 'git',
  operations: {
    log: {
      argv: ['log'],
      allow: true,
      flags: [
        { name: '--oneline', type: 'boolean' as const, allow: true },
        { name: '--max-count', type: 'integer' as const, min: 1, max: 100 },
      ],
    },
  },
};

describe('spec schema', () => {
  it('applies defaults when `defaults:` is absent', () => {
    const spec = SpecSchema.parse(MINIMAL_SPEC);
    expect(spec.defaults.timeout_ms).toBe(SPEC_DEFAULTS.timeout_ms);
    expect(spec.defaults.max_output_bytes).toBe(SPEC_DEFAULTS.max_output_bytes);
    expect(spec.defaults.cwd_jail).toEqual(['.']);
    expect(spec.defaults.env_passthrough).toContain('PATHEXT');
  });

  it('defaults every operation and flag to deny', () => {
    const spec = SpecSchema.parse({
      version: 1,
      bin: 'git',
      operations: { status: { argv: ['status'], flags: [{ name: '--short', type: 'boolean' }] } },
    });
    const op = spec.operations.status!;
    expect(op.allow).toBe(false);
    expect(op.flags[0]!.allow).toBe(false);
    expect(op.confirm).toBe(false);
    expect(op.risk).toEqual([]);
  });

  it('defaults a value flag to the `separate` joiner', () => {
    const spec = SpecSchema.parse(MINIMAL_SPEC);
    expect(spec.operations.log!.flags[1]!.joiner).toBe('separate');
  });

  it('rejects unknown keys instead of ignoring them', () => {
    const result = SpecSchema.safeParse({ ...MINIMAL_SPEC, oops: true });
    expect(result.success).toBe(false);
  });

  it('rejects an unsupported version', () => {
    expect(SpecSchema.safeParse({ ...MINIMAL_SPEC, version: 2 }).success).toBe(false);
  });

  it('filters to allowed operations and flags', () => {
    const parsed = SpecSchema.parse(MINIMAL_SPEC);
    // Hand-built normalized view: `normalizeSpec` arrives with T1.
    const op = {
      ...parsed.operations.log!,
      id: 'log',
      tool_name: 'git_log',
      yamlPath: 'operations.log',
      flags: parsed.operations.log!.flags.map((f) => ({ ...f, argKey: toArgKey(f.name) })),
      positionals: [],
      limits: { ...parsed.defaults },
    } satisfies NormalizedOperation;
    const spec = {
      ...parsed,
      operations: [op],
      byToolName: new Map([[op.tool_name, op]]),
    } satisfies NormalizedSpec;

    expect(allowedOperations(spec)).toHaveLength(1);
    expect(allowedFlags(op).map((f) => f.name)).toEqual(['--oneline']);
  });
});

describe('naming contract', () => {
  it('derives tool names from bin plus argv prefix', () => {
    expect(deriveToolName('git', ['log'])).toBe('git_log');
    expect(deriveToolName('docker', ['container', 'ls'])).toBe('docker_container_ls');
  });

  it('sanitizes characters a CLI may legitimately use', () => {
    expect(deriveToolName('gh', ['pr', 'list'])).toBe('gh_pr_list');
    expect(deriveToolName('kubectl', ['get:all'])).toBe('kubectl_get_all');
  });

  it('keeps tool names inside the 64-character MCP limit', () => {
    const name = deriveToolName('bin', [Array(40).fill('sub').join('-')]);
    expect(name.length).toBeLessThanOrEqual(64);
    expect(sanitizeToolName(name)).toBe(name);
  });

  it('derives camelCase arg keys from flag names', () => {
    expect(toArgKey('--max-count')).toBe('maxCount');
    expect(toArgKey('--oneline')).toBe('oneline');
    expect(toArgKey('--no-pager')).toBe('noPager');
    expect(toArgKey('paths')).toBe('paths');
  });
});

describe('security helpers', () => {
  it('flags tokens authored as if a shell existed', () => {
    for (const token of ['a; rm -rf /', 'a | b', '`id`', '$(id)', 'a > out', 'a\nb', 'a && b']) {
      expect(hasShellMetachar(token), token).toBe(true);
    }
    for (const token of ['--oneline', 'HEAD~5', 'src/index.ts', '-n20']) {
      expect(hasShellMetachar(token), token).toBe(false);
    }
  });

  it('recognizes unbounded jail roots', () => {
    for (const root of ['/', '\\', '~', '~/projects', 'C:\\', 'd:/']) {
      expect(isUnboundedRoot(root), root).toBe(true);
    }
    for (const root of ['.', './src', 'C:\\work\\repo']) {
      expect(isUnboundedRoot(root), root).toBe(false);
    }
  });

  it('recognizes secret-looking env var names', () => {
    for (const name of ['ANTHROPIC_API_KEY', 'GH_TOKEN', 'db_password', 'AWS_SECRET']) {
      expect(isSecretName(name), name).toBe(true);
    }
    expect(isSecretName('PATH')).toBe(false);
  });

  it('scores doctor findings with a floor of zero', () => {
    expect(scoreFindings([])).toBe(100);
    expect(
      scoreFindings([
        { id: 'limits', severity: 'warn', message: '', fix: '' },
        { id: 'bare-binary', severity: 'critical', message: '', fix: '' },
      ]),
    ).toBe(75);
    expect(
      scoreFindings(
        Array.from({ length: 9 }, () => ({
          id: 'bare-binary' as const,
          severity: 'critical' as const,
          message: '',
          fix: '',
        })),
      ),
    ).toBe(0);
  });

  it('writes generated paths with forward slashes', () => {
    expect(toPosixPath('recipes\\git.carabiner.yaml')).toBe('recipes/git.carabiner.yaml');
  });
});

describe('architecture invariants', () => {
  /** Every `.ts` file under src/, recursively. */
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) return sourceFiles(full);
      return full.endsWith('.ts') ? [full] : [];
    });
  }

  it('confines node:child_process to runtime/exec.ts', () => {
    const offenders = sourceFiles(join(repoRoot, 'src')).filter(
      (file) =>
        /child_process/.test(readFileSync(file, 'utf8')) &&
        !file.endsWith(join('runtime', 'exec.ts')),
    );
    expect(offenders).toEqual([]);
  });

  it('gitignores the local audit directory', () => {
    expect(readFileSync(join(repoRoot, '.gitignore'), 'utf8')).toContain('.carabiner/');
  });
});

describe('cli', () => {
  /** Commander writes help to stdout; keep the test output readable. */
  function silenced() {
    return vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  }

  it('prints help and exits 0', async () => {
    const spy = silenced();
    const code = await main(['node', 'carabiner', '--help']);
    const printed = spy.mock.calls.map(([chunk]) => String(chunk)).join('');
    spy.mockRestore();

    expect(code).toBe(EXIT.OK);
    for (const command of ['probe', 'serve', 'doctor', 'emit']) {
      expect(printed).toContain(command);
    }
  });

  it('prints the version and exits 0', async () => {
    const spy = silenced();
    const code = await main(['node', 'carabiner', '--version']);
    const printed = spy.mock.calls.map(([chunk]) => String(chunk)).join('');
    spy.mockRestore();

    expect(code).toBe(EXIT.OK);
    expect(printed.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('exits with the usage code on an unknown command', async () => {
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const code = await main(['node', 'carabiner', 'nope']);
    spy.mockRestore();

    expect(code).toBe(EXIT.USAGE);
  });

  it('registers every documented subcommand', async () => {
    const { buildProgram } = await import('../src/cli.js');
    const names = buildProgram()
      .commands.map((c) => c.name())
      .sort();
    expect(names).toEqual(['doctor', 'emit', 'probe', 'serve']);
  });
});
