/**
 * Public API.
 *
 * Importing `carabiner` as a library gives you the spec types, the loader and
 * the runtime primitives. Everything an embedder needs goes through here so the
 * internal module layout stays free to change.
 */

export * from './errors.js';
export * from './spec/schema.js';
export { loadSpec, parseSpec, normalizeSpec, resolveSpecPath, deriveToolName, toArgKey } from './spec/load.js';
export { stringifySpec, writeSpecFile } from './spec/write.js';
export { resolveBin, type ResolvedBin } from './runtime/resolve-bin.js';
export { buildArgv, type ToolArgs } from './runtime/argv.js';
export { resolveJailed } from './runtime/jail.js';
export { redactString, REDACTED } from './runtime/redact.js';
export { execCapture, type ExecOptions, type ExecResult } from './runtime/exec.js';
export { appendAudit, readAudit, type AuditRecord } from './audit/log.js';
export { walkCli, type WalkResult } from './probe/walk.js';
export { parseHelp, type ParsedHelp } from './probe/parse.js';
export { scoreRisk } from './probe/risk.js';
export { createServer, serveStdio, type ServeOptions } from './mcp/server.js';
export { opToTool, type ToolDefinition } from './mcp/tool.js';
export { runChecks, type Finding } from './doctor/checks.js';
export { buildReport, type Report } from './doctor/report.js';
export { emitSkill } from './emit/skill.js';
export { emitMcpJson } from './emit/mcp-json.js';
