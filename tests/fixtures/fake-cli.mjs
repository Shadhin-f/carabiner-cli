#!/usr/bin/env node
/**
 * Minimal CLI used to exercise runtime/exec.ts without depending on a real binary.
 *
 * Subcommands:
 *   fail            exit with code 7
 *   big             write `--bytes` (default 1MB) of 'x' to stdout
 *   sleep           sleep `--ms` (default 10000) milliseconds, then exit 0
 *   echo --echo V   print V verbatim to stdout, one line
 *   env             print the named env var (--name) to stdout
 */
const args = process.argv.slice(2);
const sub = args[0];

function flagValue(name, fallback) {
  const i = args.indexOf(name);
  if (i === -1 || i + 1 >= args.length) return fallback;
  return args[i + 1];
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
  default: {
    process.stderr.write(`fake-cli: unknown subcommand ${JSON.stringify(sub)}\n`);
    process.exit(2);
  }
}
