/**
 * Drives the real commander entry point (`src/cli.ts`) end-to-end: probe,
 * doctor and emit write real files in a temp directory, and a full-pipeline
 * test proves probe -> allow -> serve -> MCP call -> audit with no
 * hand-written spec.
 *
 * Implementation: task T8.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { main } from '../src/cli.js';
import { EXIT } from '../src/errors.js';
import { readAudit } from '../src/audit/log.js';
import { walkCli } from '../src/probe/walk.js';
import { writeSpecFile, stringifySpec } from '../src/spec/write.js';

const fixture = fileURLToPath(new URL('./fixtures/fake-cli.mjs', import.meta.url));
const cliPath = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const tsxBin = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url));

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'carabiner-cli-test-'));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('carabiner probe (real entry point)', () => {
  it('writes a default-deny spec file and exits 0', async () => {
    const out = join(tmpDir, 'carabiner.yaml');
    const code = await main([
      'node',
      'carabiner',
      'probe',
      'node',
      '--bin-path',
      process.execPath,
      '--out',
      out,
      '--cwd',
      tmpDir,
      '--depth',
      '0',
    ]);
    expect(code).toBe(0);
    expect(existsSync(out)).toBe(true);
  });
});

describe('carabiner doctor / emit (real entry point)', () => {
  it('doctor exits 0 and prints a score for a minimal valid spec', async () => {
    const specPath = join(tmpDir, 'carabiner.yaml');
    writeFileSync(
      specPath,
      stringifySpec({
        version: 1,
        bin: 'node',
        defaults: {},
        operations: {
          greet: { argv: ['greet'], allow: true, flags: [], positionals: [] },
        },
      }),
      'utf8',
    );

    const code = await main(['node', 'carabiner', 'doctor', '--spec', specPath, '--cwd', tmpDir]);
    expect(code).toBe(0);
  });

  it('emit mcp-json rejects an unknown target before touching the spec', async () => {
    const specPath = join(tmpDir, 'carabiner.yaml');
    writeFileSync(
      specPath,
      stringifySpec({
        version: 1,
        bin: 'node',
        defaults: {},
        operations: {
          greet: { argv: ['greet'], allow: true, flags: [], positionals: [] },
        },
      }),
      'utf8',
    );

    const code = await main([
      'node',
      'carabiner',
      'emit',
      'bogus-target',
      '--spec',
      specPath,
      '--cwd',
      tmpDir,
    ]);
    expect(code).toBe(EXIT.USAGE);
  });

  it('emit mcp-json writes a server entry referencing the spec', async () => {
    const specPath = join(tmpDir, 'carabiner.yaml');
    writeFileSync(
      specPath,
      stringifySpec({
        version: 1,
        bin: 'node',
        defaults: {},
        operations: {
          greet: { argv: ['greet'], allow: true, flags: [], positionals: [] },
        },
      }),
      'utf8',
    );
    const outPath = join(tmpDir, 'mcp.json');

    const code = await main([
      'node',
      'carabiner',
      'emit',
      'mcp-json',
      '--spec',
      specPath,
      '--cwd',
      tmpDir,
      '--out',
      outPath,
    ]);
    expect(code).toBe(0);
    expect(existsSync(outPath)).toBe(true);

    const doc = JSON.parse(readFileSync(outPath, 'utf8')) as {
      mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
    };
    const entry = doc.mcpServers['carabiner-node'];
    expect(entry).toBeDefined();
    expect(entry?.command).toBe('npx');
    expect(entry?.args).toEqual(['-y', 'carabiner', 'serve', '--spec', 'carabiner.yaml']);
    expect(entry?.env).toEqual({});
  });

  it('emit mcp-json merges into an existing .mcp.json without touching other servers', async () => {
    const specPath = join(tmpDir, 'carabiner.yaml');
    writeFileSync(
      specPath,
      stringifySpec({
        version: 1,
        bin: 'node',
        defaults: {},
        operations: {
          greet: { argv: ['greet'], allow: true, flags: [], positionals: [] },
        },
      }),
      'utf8',
    );
    const outPath = join(tmpDir, 'mcp.json');
    writeFileSync(
      outPath,
      JSON.stringify({ mcpServers: { other: { command: 'foo', args: [], env: {} } } }, null, 2),
      'utf8',
    );

    const code = await main([
      'node',
      'carabiner',
      'emit',
      'mcp-json',
      '--spec',
      specPath,
      '--cwd',
      tmpDir,
      '--out',
      outPath,
    ]);
    expect(code).toBe(0);

    const doc = JSON.parse(readFileSync(outPath, 'utf8')) as {
      mcpServers: Record<string, unknown>;
    };
    expect(doc.mcpServers.other).toEqual({ command: 'foo', args: [], env: {} });
    expect(doc.mcpServers['carabiner-node']).toBeDefined();
  });

  it('emit mcp-json fails with NO_ALLOWED_OPS when the spec allows nothing', async () => {
    const specPath = join(tmpDir, 'carabiner.yaml');
    writeFileSync(
      specPath,
      stringifySpec({
        version: 1,
        bin: 'node',
        defaults: {},
        operations: {
          greet: { argv: ['greet'], allow: false, flags: [], positionals: [] },
        },
      }),
      'utf8',
    );
    const outPath = join(tmpDir, 'mcp.json');

    const code = await main([
      'node',
      'carabiner',
      'emit',
      'mcp-json',
      '--spec',
      specPath,
      '--cwd',
      tmpDir,
      '--out',
      outPath,
    ]);
    expect(code).toBe(EXIT.NO_ALLOWED_OPS);
    expect(existsSync(outPath)).toBe(false);
  });

  it('emit skill writes SKILL.md with the allowed tool and the mcp-json snippet', async () => {
    const specPath = join(tmpDir, 'carabiner.yaml');
    writeFileSync(
      specPath,
      stringifySpec({
        version: 1,
        bin: 'node',
        defaults: {},
        operations: {
          greet: { argv: ['greet'], allow: true, flags: [], positionals: [] },
          destroy: { argv: ['destroy'], allow: false, flags: [], positionals: [] },
        },
      }),
      'utf8',
    );

    const code = await main([
      'node',
      'carabiner',
      'emit',
      'skill',
      '--spec',
      specPath,
      '--cwd',
      tmpDir,
      '--out',
      tmpDir,
    ]);
    expect(code).toBe(0);

    const skillPath = join(tmpDir, '.claude', 'skills', 'node', 'SKILL.md');
    expect(existsSync(skillPath)).toBe(true);
    const content = readFileSync(skillPath, 'utf8');
    expect(content).toContain('name: node');
    expect(content).toContain('greet');
    expect(content).toContain('destroy');
    expect(content).toContain('mcpServers');
    expect(content).toContain('carabiner-node');
  });

  it('emit skill --stdout prints content without writing files', async () => {
    const specPath = join(tmpDir, 'carabiner.yaml');
    writeFileSync(
      specPath,
      stringifySpec({
        version: 1,
        bin: 'node',
        defaults: {},
        operations: {
          greet: { argv: ['greet'], allow: true, flags: [], positionals: [] },
        },
      }),
      'utf8',
    );

    const lines: string[] = [];
    const originalWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
      lines.push(String(chunk));
      return (originalWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stdout.write;
    let code: number;
    try {
      code = await main([
        'node',
        'carabiner',
        'emit',
        'skill',
        '--spec',
        specPath,
        '--cwd',
        tmpDir,
        '--out',
        tmpDir,
        '--stdout',
      ]);
    } finally {
      process.stdout.write = originalWrite;
    }
    expect(code).toBe(0);
    expect(lines.join('')).toContain('name: node');
    expect(existsSync(join(tmpDir, '.claude'))).toBe(false);
  });
});

describe('carabiner --help / serve --help (real entry point)', () => {
  it('top-level --help lists all four subcommands and exits 0', async () => {
    const lines: string[] = [];
    const originalWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
      lines.push(String(chunk));
      return (originalWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stdout.write;
    let code: number;
    try {
      code = await main(['node', 'carabiner', '--help']);
    } finally {
      process.stdout.write = originalWrite;
    }
    const text = lines.join('');
    expect(code).toBe(0);
    for (const name of ['probe', 'serve', 'doctor', 'emit']) {
      expect(text).toContain(name);
    }
  });

  it('serve --help exits 0 without starting the server', async () => {
    const code = await main(['node', 'carabiner', 'serve', '--help']);
    expect(code).toBe(0);
  });
});

describe('full pipeline: probe -> allow -> serve -> MCP call -> audit', () => {
  it('derives a spec from the fake CLI, enables two ops and calls both over MCP', async () => {
    const specPath = join(tmpDir, 'carabiner.yaml');

    // `carabiner probe` cannot pass an argv prefix pointing at a script
    // through to a bare `node` binary (there is no CLI flag for it), so the
    // walk itself uses the same library entry point the CLI's probe command
    // delegates to, exactly as tests/probe.test.ts does.
    const result = await walkCli({
      bin: 'fake-cli',
      binPath: process.execPath,
      argvPrefix: [fixture],
      cwd: tmpDir,
    });
    const operations = result.spec.operations ?? {};
    expect(Object.keys(operations)).toEqual(expect.arrayContaining(['remote', 'destroy']));
    for (const op of Object.values(operations)) {
      expect(op.allow).toBe(false);
    }

    // The walk's argvPrefix only steers the --help probes; the resulting
    // spec's argv is the bare subcommand path, so it must be prefixed with
    // the fixture script itself before `serve` can actually spawn it.
    // Programmatically flip `remote` and `destroy` to allow:true in the
    // same pass.
    for (const [id, op] of Object.entries(operations)) {
      op.argv = [fixture, ...op.argv];
      // Derived tool names hash the full argv, and every op's argv now
      // starts with the same long fixture path, which collides once
      // truncated to the 64-char MCP tool-name limit.
      op.tool_name = id;
      if (id === 'remote' || id === 'destroy') op.allow = true;
    }
    writeSpecFile(specPath, result.spec);

    const reloaded = parseYaml(readFileSync(specPath, 'utf8')) as {
      operations: Record<string, { allow: boolean; argv: string[] }>;
    };
    expect(reloaded.operations.remote?.allow).toBe(true);
    expect(reloaded.operations.destroy?.allow).toBe(true);
    expect(reloaded.operations.remote?.argv[0]).toBe(fixture);

    const auditDir = join(tmpDir, '.carabiner');
    if (existsSync(auditDir)) rmSync(auditDir, { recursive: true, force: true });

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [tsxBin, cliPath, 'serve', '--spec', specPath, '--cwd', tmpDir],
      stderr: 'pipe',
    });
    const client = new Client({ name: 'carabiner-cli-test', version: '0.0.0' });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual(['destroy', 'remote']);

      const remoteResult = await client.callTool({
        name: 'remote',
        arguments: { command: 'origin' },
      });
      expect(remoteResult.isError).toBeFalsy();

      const destroyResult = await client.callTool({ name: 'destroy', arguments: {} });
      expect(destroyResult.isError).toBeFalsy();
    } finally {
      await client.close();
    }

    const records = readAudit(tmpDir);
    expect(records.length).toBe(2);
    expect(records.map((r) => r.op).sort()).toEqual(['destroy', 'remote']);
    for (const record of records) {
      expect(record.exitCode).toBe(0);
      expect(record.refusal).toBeUndefined();
    }
  }, 20000);
});
