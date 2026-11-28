/**
 * Aggregate findings into a score and render the report.
 *
 * Implementation: task T5.
 */

import { NotImplementedError } from '../errors.js';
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

/** Build the report from findings. Pure. */
export function buildReport(_spec: NormalizedSpec, _findings: readonly Finding[]): Report {
  throw new NotImplementedError('buildReport', 'T5');
}

/** Score for a set of findings, floored at 0. */
export function scoreFindings(findings: readonly Finding[]): number {
  const deduction = findings.reduce((sum, f) => sum + SEVERITY_WEIGHT[f.severity], 0);
  return Math.max(0, MAX_SCORE - deduction);
}

/** Grouped, colour-free text report suitable for CI logs. */
export function renderText(_report: Report): string {
  throw new NotImplementedError('renderText', 'T5');
}

/** `{ score, findings }` for `--json`. */
export function renderJson(report: Report): string {
  return JSON.stringify({ score: report.score, findings: report.findings }, null, 2);
}

/** True when `--strict` should exit nonzero. */
export function hasCritical(findings: readonly Finding[]): boolean {
  return findings.some((f) => f.severity === 'critical');
}
