#!/usr/bin/env node
/**
 * Commander entry point: `probe | serve | doctor | emit`.
 *
 * This file owns argument wiring, `--spec` resolution and the mapping from
 * errors to the exit codes in `errors.ts`. All real work lives in the modules
 * it delegates to, and every diagnostic goes to stderr so `serve` can keep
 * stdout clean for MCP framing.
 */

import { createRequire } from 'node:module';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';
import { EXIT, type ExitCode, isCarabinerError } from './errors.js';
import { loadSpec } from './spec/load.js';
import { writeSpecFile } from './spec/write.js';
import { walkCli, DEFAULT_MAX_CALLS, DEFAULT_MAX_DEPTH, formatWalkStats } from './probe/walk.js';
import { serveStdio } from './mcp/server.js';
import { runChecks } from './doctor/checks.js';
import { buildReport, hasCritical, renderJson, renderText } from './doctor/report.js';
import { emitSkill } from './emit/skill.js';
import { emitMcpJson } from './emit/mcp-json.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { version: string; description: string };

/** Diagnostics never go to stdout: `serve` owns that stream. */
function warn(message: string): void {
  process.stderr.write(`${message}\n`);
}

function out(message: string): void {
  process.stdout.write(`${message}\n`);
}

export function buildProgram(): Command {
  const program = new Command();

  // Set before any `.command()` call: Commander only propagates
  // `exitOverride` to subcommands that are created after it is configured,
  // so a subcommand's own `--help` would otherwise call `process.exit`
  // directly instead of throwing a `CommanderError` main() can catch.
  program
    .exitOverride()
    .name('carabiner')
    .description(pkg.description)
    .version(pkg.version, '-v, --version')
    .showHelpAfterError('(run `carabiner --help` for usage)')
    .addHelpText(
      'after',
      [
        '',
        'Exit codes:',
        '  0  success',
        '  1  runtime error, or `doctor --strict` found a critical finding',
        '  2  bad usage',
        '  3  spec missing or invalid',
        '  4  spec valid but no operations are allowed',
      ].join('\n'),
    );

  program
    .command('probe')
    .argument('<bin>', 'binary to probe, e.g. git')
    .description('walk a CLI\'s --help tree and write a default-deny carabiner.yaml')
    .option('--depth <n>', 'maximum subcommand depth', String(DEFAULT_MAX_DEPTH))
    .option('--max-calls <n>', 'total --help invocations allowed', String(DEFAULT_MAX_CALLS))
    .option('--out <file>', 'spec file to write', 'carabiner.yaml')
    .option('--bin-path <file>', 'absolute path to the executable, bypassing PATH')
    .option('--cwd <dir>', 'working directory', process.cwd())
    .action(async (bin: string, opts) => {
      const result = await walkCli({
        bin,
        binPath: opts.binPath,
        cwd: opts.cwd,
        maxDepth: Number(opts.depth),
        maxCalls: Number(opts.maxCalls),
      });
      writeSpecFile(opts.out, result.spec);
      out(formatWalkStats(result.stats));
      out(`wrote ${opts.out} - review it, then set allow: true on the operations you want.`);
    });

  program
    .command('serve')
    .description('run the stdio MCP server exposing only allowed operations')
    .option('--spec <file>', 'spec file (default: carabiner.yaml in --cwd)')
    .option('--cwd <dir>', 'working directory for child processes and the audit log', process.cwd())
    .action(async (opts) => {
      const spec = loadSpec({ specPath: opts.spec, cwd: opts.cwd });
      await serveStdio({ spec, cwd: opts.cwd, log: warn });
    });

  program
    .command('doctor')
    .description('static risk report for a spec')
    .option('--spec <file>', 'spec file (default: carabiner.yaml in --cwd)')
    .option('--cwd <dir>', 'working directory', process.cwd())
    .option('--json', 'emit { score, findings } as JSON', false)
    .option('--strict', 'exit 1 when any critical finding exists', false)
    .action((opts) => {
      const spec = loadSpec({ specPath: opts.spec, cwd: opts.cwd });
      const findings = runChecks(spec);
      const report = buildReport(spec, findings);
      out(opts.json ? renderJson(report) : renderText(report));
      if (opts.strict && hasCritical(findings)) process.exitCode = EXIT.ERROR;
    });

  program
    .command('emit')
    .argument('<target>', 'skill | mcp-json')
    .description('generate a Claude Code skill folder or an .mcp.json entry')
    .option('--spec <file>', 'spec file (default: carabiner.yaml in --cwd)')
    .option('--cwd <dir>', 'working directory', process.cwd())
    .option('--out <path>', 'output directory (skill) or file (mcp-json)')
    .option('--name <id>', 'skill or server name (default: the spec bin)')
    .option('--stdout', 'print to stdout instead of writing files', false)
    .action((target: string, opts) => {
      if (target !== 'skill' && target !== 'mcp-json') {
        throw new CommanderError(
          EXIT.USAGE,
          'carabiner.emit.badTarget',
          `unknown emit target "${target}" (expected skill or mcp-json)`,
        );
      }
      const spec = loadSpec({ specPath: opts.spec, cwd: opts.cwd });
      const specPath = spec.specPath ? relative(opts.cwd, spec.specPath) : opts.spec;
      const result =
        target === 'skill'
          ? emitSkill({
              spec,
              name: opts.name,
              outDir: opts.out,
              specPath,
              stdout: opts.stdout,
            })
          : emitMcpJson({
              spec,
              name: opts.name,
              outPath: opts.out,
              specPath,
              cwd: opts.cwd,
              stdout: opts.stdout,
            });

      if (opts.stdout) {
        out(result.content);
        return;
      }
      for (const file of result.files) warn(`wrote ${file}`);
    });

  return program;
}

/**
 * Parse and run. Returns the exit code rather than calling `process.exit`, so
 * tests can drive the real entry point in-process.
 */
export async function main(argv: readonly string[] = process.argv): Promise<ExitCode> {
  const program = buildProgram();
  try {
    await program.parseAsync([...argv]);
    return (process.exitCode as ExitCode | undefined) ?? EXIT.OK;
  } catch (err) {
    if (err instanceof CommanderError) {
      // `--help` and `--version` land here with exitCode 0.
      return err.exitCode === 0 ? EXIT.OK : EXIT.USAGE;
    }
    if (isCarabinerError(err)) {
      warn(`carabiner: ${err.format()}`);
      return err.exitCode;
    }
    warn(`carabiner: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.ERROR;
  }
}

/** True when this module is the process entry point rather than a test import. */
function isDirectInvocation(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return resolve(fileURLToPath(import.meta.url)) === resolve(entry);
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  process.exitCode = await main();
}
