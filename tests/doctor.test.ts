/**
 * Task T5: carabiner doctor - static risk report.
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';

import { main } from '../src/cli.js';
import { EXIT } from '../src/errors.js';
import { parseSpec } from '../src/spec/load.js';
import { CHECK_IDS, runChecks } from '../src/doctor/checks.js';
import { buildReport, hasCritical } from '../src/doctor/report.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const BAD_FIXTURE = {
  version: 1 as const,
  bin: 'rm',
  defaults: {
    // unbounded jail
    cwd_jail: ['C:\\'],
    // secret-looking env var
    env_passthrough: ['PATH', 'ANTHROPIC_API_KEY'],
  },
  operations: {
    // bare binary: empty argv prefix, allowed
    everything: {
      argv: [],
      allow: true,
    },
    // allowed op carrying an allowed destructive flag
    wipe: {
      argv: ['wipe'],
      allow: true,
      flags: [{ name: '--force', type: 'boolean' as const, risk: ['destructive:force'], allow: true }],
    },
    // shell metacharacter baked into a literal argv token
    inject: {
      argv: ['run; rm -rf /'],
      allow: true,
    },
  },
};

const GOOD_FIXTURE = {
  version: 1 as const,
  bin: 'git',
  operations: {
    log: {
      argv: ['log'],
      allow: true,
      flags: [{ name: '--oneline', type: 'boolean' as const, allow: true }],
    },
  },
};

describe('doctor checks', () => {
  it('flags a deliberately bad spec with at least four distinct critical findings and a score of 0', () => {
    const spec = parseSpec(BAD_FIXTURE);
    const findings = runChecks(spec);
    const criticalIds = new Set(
      findings.filter((f) => f.severity === 'critical').map((f) => f.id),
    );

    expect(criticalIds.size).toBeGreaterThanOrEqual(4);
    expect(criticalIds).toContain(CHECK_IDS.ALLOWED_RISK);
    expect(criticalIds).toContain(CHECK_IDS.UNBOUNDED_JAIL);
    expect(criticalIds).toContain(CHECK_IDS.SECRET_ENV);
    expect(criticalIds).toContain(CHECK_IDS.BARE_BINARY);
    expect(criticalIds).toContain(CHECK_IDS.SHELL_METACHAR);

    const report = buildReport(spec, findings);
    expect(report.score).toBe(0);
    expect(hasCritical(findings)).toBe(true);
  });

  it('every finding carries a concrete, actionable fix', () => {
    const spec = parseSpec(BAD_FIXTURE);
    for (const finding of runChecks(spec)) {
      expect(finding.fix.length).toBeGreaterThan(0);
    }
  });

  it('does not flag risk on a denied operation or an unallowed flag', () => {
    const spec = parseSpec({
      version: 1 as const,
      bin: 'git',
      operations: {
        push: {
          argv: ['push'],
          allow: false,
          risk: ['network:transfer'],
          flags: [{ name: '--force', type: 'boolean' as const, risk: ['destructive:force'] }],
        },
      },
    });
    const findings = runChecks(spec);
    expect(findings.filter((f) => f.id === CHECK_IDS.ALLOWED_RISK)).toEqual([]);
    expect(findings.filter((f) => f.id === CHECK_IDS.UNGATED_MUTATION)).toEqual([]);
  });

  it('passes a clean minimal spec with no criticals', () => {
    const spec = parseSpec(GOOD_FIXTURE);
    const findings = runChecks(spec);
    expect(hasCritical(findings)).toBe(false);
  });
});

describe('recipes/git.carabiner.yaml', () => {
  it('has zero criticals and a score of at least 90', async () => {
    const { loadSpec } = await import('../src/spec/load.js');
    const spec = loadSpec({ specPath: join(repoRoot, 'recipes', 'git.carabiner.yaml') });
    const findings = runChecks(spec);
    const report = buildReport(spec, findings);

    expect(hasCritical(findings)).toBe(false);
    expect(report.score).toBeGreaterThanOrEqual(90);
  });

  it('exits 0 under `carabiner doctor`', async () => {
    const code = await main([
      'node',
      'carabiner',
      'doctor',
      '--spec',
      join(repoRoot, 'recipes', 'git.carabiner.yaml'),
    ]);
    expect(code).toBe(EXIT.OK);
  });
});

describe('carabiner doctor --strict', () => {
  it('exits with the error code when the bad fixture has a critical finding', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'carabiner-doctor-'));
    const specPath = join(dir, 'carabiner.yaml');
    writeFileSync(specPath, stringify(BAD_FIXTURE), 'utf8');

    const code = await main(['node', 'carabiner', 'doctor', '--spec', specPath, '--strict']);
    expect(code).toBe(EXIT.ERROR);
  });

  it('exits 0 on a clean spec even with --strict', async () => {
    process.exitCode = undefined;
    const code = await main([
      'node',
      'carabiner',
      'doctor',
      '--spec',
      join(repoRoot, 'recipes', 'git.carabiner.yaml'),
      '--strict',
    ]);
    expect(code).toBe(EXIT.OK);
  });
});
