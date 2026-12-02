# Carabiner

[![M8ven Score](https://m8ven.ai/badge/mcp/shadhin-f-carabiner-cli-6knn2k?v=cb146a71b1829d1a1d9969027dbc3c04)](https://m8ven.ai/mcp/shadhin-f-carabiner-cli-6knn2k?s=readme)

> Clip any existing CLI onto your coding agent — typed, allowlisted, audited, no shell access.

Agents get CLIs one of two bad ways today: a raw shell tool (one prompt injection away from
`rm -rf`) or hand-written MCP wrappers that rot the moment the CLI ships a new flag. Carabiner is
the missing middle. Point it at a binary, review one declarative file, and serve exactly the
operations you approved as typed MCP tools.

```console
$ npx carabiner probe git          # walk --help, write a default-deny carabiner.yaml
$ $EDITOR carabiner.yaml           # flip allow: true on the three ops you want
$ npx carabiner doctor             # static risk report before you commit
$ npx carabiner serve              # stdio MCP server exposing only those ops
```

## Status

Base scaffolding. The CLI, spec schema and module seams are in place; each command's
implementation lands with its task (T1–T8). Unimplemented seams fail loudly with the owning task
id rather than silently no-oping.

## Quickstart (Windows, PowerShell)

```powershell
npm install
npx tsx src/cli.ts --help
npm run check           # typecheck + tests
```

## How it works

One zod-validated spec (`carabiner.yaml`) is the single source of truth for what an agent may do
with a third-party CLI. The pipeline runs one way:

```
probe  ->  carabiner.yaml  ->  spec/load  ->  serve   (stdio MCP server)
                                          ->  doctor  (static risk report)
                                          ->  emit    (skill folder / .mcp.json)
```

Enforcement is deliberately concentrated. `src/runtime/exec.ts` is the only module that imports
`node:child_process`; it always spawns an argv array with `shell: false`, wrapped in a timeout,
output byte caps, an env allowlist, secret redaction and a JSONL audit append. Probe's own
`--help` calls route through it too, so the codebase has exactly one spawn site — and a test
asserts it stays that way.

Agents never pass flag strings. Tools accept typed named arguments (`{ oneline: true, maxCount: 20 }`)
and `runtime/argv.ts` maps them to tokens using the spec's per-flag allowlist, with path-typed
values forced through a jail resolver.

## Security model

- **Default-deny.** `probe` emits every operation and flag as `allow: false`. Enabling a tool is a
  visible one-line diff your teammates can review in a PR.
- **No shell, ever.** argv-array spawn with `shell: false`. A `.cmd`/`.bat` shim is a hard error
  pointing at the `bin_path` escape hatch, not a silent `cmd.exe /c` fallback.
- **Typed arguments.** zod validation per operation, `.strict()` so unknown keys are refused.
- **Path jail.** `path`-typed values must resolve inside `cwd_jail`, checked with `path.relative`.
- **Confirm and dry-run gating.** An injected call without `confirm: true` gets a dry-run preview
  instead of a mutation.
- **Bounded output.** Per-stream byte caps and wall-clock timeouts, with truncation reported.
- **Audit trail.** Every call — including refusals that never spawned — is appended to
  `.carabiner/audit.jsonl`, with secrets redacted from env and output.

Non-goals are documented alongside the full security write-up in task T7.

## Layout

| Path | Role |
| --- | --- |
| `src/cli.ts` | commander entry: `probe` / `serve` / `doctor` / `emit`, exit codes |
| `src/spec/` | the carabiner.yaml contract: schema, loader, YAML writer |
| `src/runtime/` | enforcement: bin resolution, argv builder, path jail, redaction, exec |
| `src/audit/` | append-only JSONL audit log |
| `src/probe/` | `--help` capture, parser, risk tables, capped tree walk |
| `src/mcp/` | stdio MCP server and the op-to-tool builder |
| `src/doctor/` | pure static checks and report rendering |
| `src/emit/` | Claude Code skill folder and `.mcp.json` generation |
| `recipes/` | pre-reviewed default-deny starter specs |

## Scripts

| Command | Purpose |
| --- | --- |
| `npm test` | vitest run |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run check` | typecheck then test |
| `npm run build` | compile to `dist/` |
| `npm run dev` | run the CLI from source via tsx |

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | success |
| 1 | runtime error, or `doctor --strict` found a critical finding |
| 2 | bad usage |
| 3 | spec missing or invalid |
| 4 | spec valid but no operations are allowed |

## License

MIT
