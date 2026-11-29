/**
 * Aggregate findings into a score and render the report.
 */

import type { NormalizedSpec } from '../spec/schema.js';
import type { Finding, Severity } from './checks.js';

/** Points deducted per finding. `info` is free. */
export const SEVERITY_WEIGHT: Record<Severity, number> = {
  critical: 20,
  warn: 5,
  info: 0,
};

export const MAX_SCORE = 100;

export interface Report {
  /** 100 minus weighted deductions, floored at 0. */
  readonly score: number;
  readonly findings: readonly Finding[];
  readonly counts: Readonly<Record<Severity, number>>;
  /** One-line human verdict derived from the score and critical count. */
  readonly verdict: string;
}

const SEVERITY_ORDER: readonly Severity[] = ['critical', 'warn', 'info'];

/** Score for a set of findings, floored at 0. */
export function scoreFindings(findings: readonly Finding[]): number {
  const deduction = findings.reduce((sum, f) => sum + SEVERITY_WEIGHT[f.severity], 0);
  return Math.max(0, MAX_SCORE - deduction);
}

function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { critical: 0, warn: 0, info: 0 };
  for (const f of findings) counts[f.severity] += 1;
  return counts;
}

function verdictFor(score: number, counts: Readonly<Record<Severity, number>>): string {
  if (counts.critical > 0) {
    return `FAIL - ${counts.critical} critical finding(s) (score ${score}/100)`;
  }
  if (counts.warn > 0) {
    return `PASS WITH WARNINGS - ${counts.warn} warning(s) (score ${score}/100)`;
  }
  return `PASS - no issues found (score ${score}/100)`;
}

/** Build the report from findings. Pure. */
export function buildReport(_spec: NormalizedSpec, findings: readonly Finding[]): Report {
  const counts = countBySeverity(findings);
  const score = scoreFindings(findings);
  return { score, findings, counts, verdict: verdictFor(score, counts) };
}

/** Grouped, colour-free text report suitable for CI logs. */
export function renderText(report: Report): string {
  const lines: string[] = [];
  lines.push(`carabiner doctor - score ${report.score}/100`);
  lines.push(report.verdict);

  for (const severity of SEVERITY_ORDER) {
    const group = report.findings.filter((f) => f.severity === severity);
    if (group.length === 0) continue;
    lines.push('');
    lines.push(`${severity.toUpperCase()} (${group.length})`);
    for (const finding of group) {
      lines.push(`  [${finding.id}] ${finding.message}`);
      if (finding.path) lines.push(`    path: ${finding.path}`);
      lines.push(`    fix: ${finding.fix}`);
    }
  }

  return lines.join('\n');
}

/** `{ score, findings }` for `--json`. */
export function renderJson(report: Report): string {
  return JSON.stringify({ score: report.score, findings: report.findings }, null, 2);
}

/** True when `--strict` should exit nonzero. */
export function hasCritical(findings: readonly Finding[]): boolean {
  return findings.some((f) => f.severity === 'critical');
}
