/**
 * End-to-end MCP stdio server: a real MCP Client over stdio drives `carabiner
 * serve` as a child process, spawned via tsx so the TypeScript source runs
 * without a build step.
 *
 * Implementation: task T4.
 */

import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { readAudit } from '../src/audit/log.js';

const fixturesDir = fileURLToPath(new URL('./fixtures', import.meta.url));
const specPath = join(fixturesDir, 'fake.carabiner.yaml');
const cliPath = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const tsxBin = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url));
const auditDir = join(fixturesDir, '.carabiner');

function freshClient(): { client: Client; transport: StdioClientTransport } {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [tsxBin, cliPath, 'serve', '--spec', specPath, '--cwd', fixturesDir],
    stderr: 'pipe',
  });
  const client = new Client({ name: 'carabiner-e2e-test', version: '0.0.0' });
  return { client, transport };
}

describe('mcp stdio server (e2e)', () => {
  beforeEach(() => {
    if (existsSync(auditDir)) rmSync(auditDir, { recursive: true, force: true });
  });

  afterEach(() => {
    if (existsSync(auditDir)) rmSync(auditDir, { recursive: true, force: true });
  });

  it('lists only the allowed operations', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual(['deploy', 'greet', 'readpath', 'readpaths']);
    } finally {
      await client.close();
    }
  }, 15000);

  it('executes a valid call and returns the fixture stdout', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: 'greet', arguments: { name: 'ada', count: 2 } });
      expect(result.isError).toBeFalsy();
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      expect(text).toContain('hello ada x2');
    } finally {
      await client.close();
    }
  }, 15000);

  it('refuses an unknown argument key without spawning', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: 'greet', arguments: { name: 'ada', bogus: true } });
      expect(result.isError).toBe(true);
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      expect(text).toContain('bogus');
    } finally {
      await client.close();
    }

    const records = readAudit(fixturesDir);
    const refusal = records.find((r) => r.refusal === 'undeclared_arg');
    expect(refusal).toBeDefined();
    expect(refusal?.argv).toEqual([]);
  }, 15000);

  it('refuses an out-of-range integer without spawning', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: 'greet', arguments: { name: 'ada', count: 99 } });
      expect(result.isError).toBe(true);
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      expect(text).toContain('count');
    } finally {
      await client.close();
    }

    const records = readAudit(fixturesDir);
    const refusal = records.find((r) => r.refusal === 'invalid_args');
    expect(refusal).toBeDefined();
  }, 15000);

  it('returns a dry-run preview when a confirm-gated op is called without confirm', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: 'deploy', arguments: {} });
      expect(result.isError).toBeFalsy();
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      expect(text).toContain('--dry-run');
      expect(text.toLowerCase()).toContain('confirm');
    } finally {
      await client.close();
    }
  }, 15000);

  it('executes the confirm-gated op when confirm:true is passed', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: 'deploy', arguments: { confirm: true } });
      expect(result.isError).toBeFalsy();
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      expect(text).toContain('deployed');
    } finally {
      await client.close();
    }
  }, 15000);

  it('refuses a path argument that escapes the jail', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const result = await client.callTool({
        name: 'readpath',
        arguments: { file: '../../package.json' },
      });
      expect(result.isError).toBe(true);
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      expect(text.toLowerCase()).toContain('jail');
    } finally {
      await client.close();
    }

    const records = readAudit(fixturesDir);
    const refusal = records.find((r) => r.refusal === 'jail_violation');
    expect(refusal).toBeDefined();
  }, 15000);

  it('resolves a path argument inside the jail', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: 'readpath', arguments: { file: 'fake-cli.mjs' } });
      expect(result.isError).toBeFalsy();
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      expect(text).toContain('fake-cli.mjs');
    } finally {
      await client.close();
    }
  }, 15000);

  it('resolves each repeatable path flag value to its own distinct jailed path', async () => {
    const { client, transport } = freshClient();
    await client.connect(transport);
    try {
      const result = await client.callTool({
        name: 'readpaths',
        arguments: { path: ['fake-cli.mjs', 'fake.carabiner.yaml'] },
      });
      expect(result.isError).toBeFalsy();
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      const lines = text.trim().split('\n');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain('fake-cli.mjs');
      expect(lines[1]).toContain('fake.carabiner.yaml');
      expect(lines[0]).not.toContain(',');
      expect(lines[1]).not.toContain(',');
      expect(lines[0]).not.toEqual(lines[1]);
    } finally {
      await client.close();
    }
  }, 15000);
});
