/**
 * Probe: help capture, parser, risk heuristics, capped recursive walk.
 *
 * Implementation: task T3.
 */

import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

import { captureHelp, hashHelp, helpArgv } from '../src/probe/help.js';
import { inferFlagType, parseEnumMetavar, parseHelp, parseUsagePositionals } from '../src/probe/parse.js';
import { scoreRisk, worstSeverity } from '../src/probe/risk.js';
import { DEFAULT_MAX_DEPTH, walkCli } from '../src/probe/walk.js';
import { resolveBin } from '../src/runtime/resolve-bin.js';
import { parseSpec } from '../src/spec/load.js';
import { stringifySpec } from '../src/spec/write.js';

const fixture = fileURLToPath(new URL('./fixtures/fake-cli.mjs', import.meta.url));

/** Every `walkCli` call in this suite targets the fake CLI fixture through node. */
function fakeCliWalk(overrides: Partial<Parameters<typeof walkCli>[0]> = {}) {
  return walkCli({
    bin: 'node',
    binPath: process.execPath,
    argvPrefix: [fixture],
    cwd: process.cwd(),
    ...overrides,
  });
}

describe('helpArgv', () => {
  it('maps each strategy to its argv tokens', () => {
    expect(helpArgv(['remote', 'add'], 'long-flag')).toEqual(['remote', 'add', '--help']);
    expect(helpArgv(['remote'], 'short-flag')).toEqual(['remote', '-h']);
    expect(helpArgv(['remote'], 'help-subcommand')).toEqual(['help', 'remote']);
    expect(helpArgv([], 'long-flag')).toEqual(['--help']);
  });
});

describe('hashHelp', () => {
  it('is stable for identical text and differs otherwise', () => {
    expect(hashHelp('a')).toBe(hashHelp('a'));
    expect(hashHelp('a')).not.toBe(hashHelp('b'));
  });
});

describe('captureHelp', () => {
  it('captures stdout help text for a nested path', async () => {
    const bin = resolveBin('node', { binPath: process.execPath });
    const capture = await captureHelp(['remote', 'add'], {
      bin,
      cwd: process.cwd(),
      envPassthrough: ['PATH'],
      argvPrefix: [fixture],
    });
    expect(capture).toBeDefined();
    expect(capture!.stream).toBe('stdout');
    expect(capture!.exitCode).toBe(0);
    expect(capture!.text).toContain('fake-cli remote add');
  });

  it('returns undefined once the call budget is exhausted', async () => {
    const bin = resolveBin('node', { binPath: process.execPath });
    const capture = await captureHelp(['remote'], {
      bin,
      cwd: process.cwd(),
      envPassthrough: ['PATH'],
      argvPrefix: [fixture],
      budget: { remaining: 0 },
    });
    expect(capture).toBeUndefined();
  });
});

describe('parseHelp', () => {
  it('parses subcommands, flag types and joiners', () => {
    const parsed = parseHelp(`usage: fake-cli remote <command>

Commands:
  add         add a remote

Options:
  --count <n>      number of retries
  --mode=<a|b>     run mode
`);
    expect(parsed.subcommands).toEqual([{ name: 'add', summary: 'add a remote' }]);

    const count = parsed.flags.find((f) => f.name === '--count')!;
    expect(count.type).toBe('integer');
    expect(count.joiner).toBe('separate');

    const mode = parsed.flags.find((f) => f.name === '--mode')!;
    expect(mode.type).toBe('enum');
    expect(mode.joiner).toBe('equals');
    expect(parseEnumMetavar(mode.arg_name!)).toEqual(['a', 'b']);
  });

  it('infers flag types from metavars', () => {
    expect(inferFlagType(undefined)).toBe('boolean');
    expect(inferFlagType('<file>')).toBe('path');
    expect(inferFlagType('<n>')).toBe('integer');
    expect(inferFlagType('<a|b>')).toBe('enum');
    expect(inferFlagType('<name>')).toBe('string');
  });

  it('derives positionals from a usage line', () => {
    const positionals = parseUsagePositionals('usage: fake-cli remote add <name> <url>');
    expect(positionals).toEqual([
      { name: 'name', type: 'string', required: true, variadic: false },
      { name: 'url', type: 'string', required: true, variadic: false },
    ]);
  });

  it('ignores flag-shaped tokens inside the usage line', () => {
    const positionals = parseUsagePositionals('usage: fake-cli log [--oneline] [paths...]');
    expect(positionals).toEqual([{ name: 'paths', type: 'path', required: false, variadic: true }]);
  });
});

describe('scoreRisk', () => {
  it('flags destructive subcommand verbs', () => {
    expect(scoreRisk(['destroy'])).toContain('destructive:destroy');
    expect(scoreRisk(['remote', 'add'])).toEqual([]);
  });

  it('flags destructive and auto-confirm flags without matching command verbs', () => {
    expect(scoreRisk(['remote', 'add'], '--force')).toContain('destructive:force');
    expect(scoreRisk([], '--yes')).toContain('destructive:auto-confirm');
  });

  it('rolls reasons up to a worst severity', () => {
    expect(worstSeverity([])).toBeUndefined();
    expect(worstSeverity(['write:output-path'])).toBe('warn');
    expect(worstSeverity(['destructive:force'])).toBe('critical');
  });
});

describe('walkCli', () => {
  it('discovers a nested subcommand at depth 2 by default', async () => {
    const result = await fakeCliWalk();
    expect(Object.keys(result.spec.operations ?? {})).toEqual(
      expect.arrayContaining(['remote', 'remote_add', 'destroy']),
    );
    expect(result.stats.maxDepthReached).toBe(DEFAULT_MAX_DEPTH);
  });

  it('types --count as integer and --mode=<a|b> as an enum with the equals joiner', async () => {
    const result = await fakeCliWalk();
    const remote = result.spec.operations!.remote!;
    const count = remote.flags!.find((f) => f.name === '--count')!;
    expect(count.type).toBe('integer');
    const mode = remote.flags!.find((f) => f.name === '--mode')!;
    expect(mode.type).toBe('enum');
    expect(mode.joiner).toBe('equals');
    expect(mode.enum).toEqual(['a', 'b']);
  });

  it('marks --force and the destroy op with non-empty risk', async () => {
    const result = await fakeCliWalk();
    const destroy = result.spec.operations!.destroy!;
    expect(destroy.risk!.length).toBeGreaterThan(0);
    const force = destroy.flags!.find((f) => f.name === '--force')!;
    expect(force.risk!.length).toBeGreaterThan(0);
  });

  it('emits every operation and flag as allow:false', async () => {
    const result = await fakeCliWalk();
    for (const op of Object.values(result.spec.operations ?? {})) {
      expect(op.allow).toBe(false);
      for (const flag of op.flags ?? []) {
        expect(flag.allow).toBe(false);
      }
    }
  });

  it('stays under the --max-calls budget', async () => {
    const result = await fakeCliWalk({ maxCalls: 3 });
    expect(result.stats.helpCalls).toBeLessThanOrEqual(3);
    expect(result.stats.truncated).toBe(true);
  });

  it('writes a spec that loads cleanly via spec/load.ts', async () => {
    const result = await fakeCliWalk();
    const yamlText = stringifySpec(result.spec);
    const normalized = parseSpec(parseYaml(yamlText));
    expect(normalized.operations.length).toBe(result.stats.operations);
    const remoteAdd = normalized.operations.find((op) => op.argv.join(' ') === 'remote add');
    expect(remoteAdd).toBeDefined();
  });
});
