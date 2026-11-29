#!/usr/bin/env node
/**
 * Minimal CLI used to exercise runtime/exec.ts and probe/*.ts without
 * depending on a real binary.
 *
 * Subcommands:
 *   fail            exit with code 7
 *   big             write `--bytes` (default 1MB) of 'x' to stdout
 *   sleep           sleep `--ms` (default 10000) milliseconds, then exit 0
 *   echo --echo V   print V verbatim to stdout, one line
 *   env             print the named env var (--name) to stdout
 *   remote          lists remotes; has a nested `add` subcommand
 *   remote add      add a remote (depth 2)
 *   destroy         a deliberately destructive-sounding op, for risk tests
 *
 * `--help`, `-h` and `help <path...>` are all understood for every path
 * above, so tests/probe.test.ts can walk this fixture like a real CLI.
 */
const args = process.argv.slice(2);
const sub = args[0];

function flagValue(name, fallback) {
  const i = args.indexOf(name);
  if (i === -1 || i + 1 >= args.length) return fallback;
  return args[i + 1];
}

const HELP_TEXT = {
  '': `usage: fake-cli <command> [options]

Commands:
  remote        manage remotes
  destroy       destroy all local state
`,
  remote: `usage: fake-cli remote <command>

Commands:
  add         add a remote

Options:
  --count <n>      number of retries
  --mode=<a|b>     run mode
`,
  'remote add': `usage: fake-cli remote add <name> <url>

Options:
  --force         overwrite an existing remote of the same name
`,
  destroy: `usage: fake-cli destroy

Options:
  --force     required to actually destroy anything
`,
};

function helpPathFor(tokens) {
  if (tokens[0] === 'help') return tokens.slice(1).join(' ');
  const helpIdx = tokens.findIndex((t) => t === '--help' || t === '-h');
  if (helpIdx === -1) return undefined;
  return tokens.slice(0, helpIdx).join(' ');
}

const helpPath = helpPathFor(args);
if (helpPath !== undefined) {
  const text = HELP_TEXT[helpPath];
  if (text === undefined) {
    process.stderr.write(`fake-cli: unknown path ${JSON.stringify(helpPath)}\n`);
    process.exit(2);
  }
  process.stdout.write(text);
  process.exit(0);
}

switch (sub) {
  case 'fail': {
    process.exit(7);
    break;
  }
  case 'big': {
    const bytes = Number(flagValue('--bytes', '1048576'));
    process.stdout.write('x'.repeat(bytes));
    process.exit(0);
    break;
  }
  case 'sleep': {
    const ms = Number(flagValue('--ms', '10000'));
    setTimeout(() => process.exit(0), ms);
    break;
  }
  case 'echo': {
    const value = flagValue('--echo', '');
    process.stdout.write(`${value}\n`);
    process.exit(0);
    break;
  }
  case 'env': {
    const name = flagValue('--name', '');
    process.stdout.write(`${process.env[name] ?? ''}\n`);
    process.exit(0);
    break;
  }
  case 'greet': {
    const name = flagValue('--name', 'world');
    const count = Number(flagValue('--count', '1'));
    process.stdout.write(`hello ${name} x${count}\n`);
    process.exit(0);
    break;
  }
  case 'deploy': {
    if (args.includes('--dry-run')) {
      process.stdout.write('dry-run: would deploy (--dry-run)\n');
    } else {
      process.stdout.write('deployed\n');
    }
    process.exit(0);
    break;
  }
  case 'readpath': {
    const file = flagValue('--file', '');
    process.stdout.write(`path: ${file}\n`);
    process.exit(0);
    break;
  }
  case 'readpaths': {
    const paths = args.slice(1).filter((a) => a !== '--path');
    for (const p of paths) process.stdout.write(`path: ${p}\n`);
    process.exit(0);
    break;
  }
  case 'remote': {
    process.stdout.write('origin\n');
    process.exit(0);
    break;
  }
  case 'destroy': {
    process.stdout.write('destroyed\n');
    process.exit(0);
    break;
  }
  default: {
    process.stderr.write(`fake-cli: unknown subcommand ${JSON.stringify(sub)}\n`);
    process.exit(2);
  }
}
