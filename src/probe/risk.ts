/**
 * Shared risk pattern tables.
 *
 * Used by `probe` to annotate a freshly generated spec and by `doctor` to
 * escalate anything risky that someone has since set `allow: true`. Keeping one
 * table means the two commands can never disagree about what is dangerous.
 *
 * Implementation: task T3.
 */

/** Risk families, ordered by how loudly `doctor` complains. */
export type RiskCategory = 'destructive' | 'exec' | 'network' | 'write';

/** `doctor` maps these to severities: destructive/exec -> critical, network/write -> warn. */
export const RISK_SEVERITY: Record<RiskCategory, 'critical' | 'warn'> = {
  destructive: 'critical',
  exec: 'critical',
  network: 'warn',
  write: 'warn',
};

export interface RiskPattern {
  readonly category: RiskCategory;
  /** Matched against a subcommand token or a flag name. */
  readonly pattern: RegExp;
  /** Reason string stored in the spec's `risk:` array. */
  readonly reason: string;
}

/** Subcommand verbs that change or destroy state. */
export const DESTRUCTIVE_COMMANDS: readonly RiskPattern[] = [
  { category: 'destructive', pattern: /^(rm|remove|delete|del)$/i, reason: 'destructive:delete' },
  { category: 'destructive', pattern: /^(prune|purge|clean)$/i, reason: 'destructive:prune' },
  { category: 'destructive', pattern: /^(reset|restore|revert)$/i, reason: 'destructive:reset' },
  { category: 'destructive', pattern: /^(destroy|drop|truncate)$/i, reason: 'destructive:destroy' },
  { category: 'destructive', pattern: /^(kill|stop|terminate)$/i, reason: 'destructive:kill' },
  { category: 'destructive', pattern: /^(mv|move|rename|overwrite)$/i, reason: 'destructive:move' },
];

/** Flags that unlock or widen destructive behaviour. */
export const DESTRUCTIVE_FLAGS: readonly RiskPattern[] = [
  { category: 'destructive', pattern: /^--force$|^-f$/i, reason: 'destructive:force' },
  { category: 'destructive', pattern: /^--hard$|^--no-preserve-root$/i, reason: 'destructive:hard' },
  { category: 'destructive', pattern: /^--yes$|^-y$/i, reason: 'destructive:auto-confirm' },
  { category: 'destructive', pattern: /^--delete$|^--prune$/i, reason: 'destructive:delete' },
  { category: 'write', pattern: /^--overwrite$|^--output$|^-o$/i, reason: 'write:output-path' },
];

/** Surfaces that let the caller run arbitrary code or rewrite the CLI's own config. */
export const EXEC_PATTERNS: readonly RiskPattern[] = [
  { category: 'exec', pattern: /^--exec$|^--eval$|^-c$/i, reason: 'exec:arbitrary-command' },
  { category: 'exec', pattern: /^--upload-pack$|^--receive-pack$/i, reason: 'exec:pack-program' },
  { category: 'exec', pattern: /^--filter$|^--config$/i, reason: 'exec:config-override' },
  { category: 'exec', pattern: /^(exec|run|eval|shell|sh|bash)$/i, reason: 'exec:subcommand' },
];

/** Surfaces that reach the network or touch credentials. */
export const NETWORK_PATTERNS: readonly RiskPattern[] = [
  { category: 'network', pattern: /^(push|pull|fetch|clone)$/i, reason: 'network:transfer' },
  { category: 'network', pattern: /^(login|logout|auth)$/i, reason: 'network:auth' },
  { category: 'network', pattern: /^--url$|^--remote$|^--proxy$/i, reason: 'network:endpoint' },
];

/** Every table, in one array, for exhaustive scans. */
export const ALL_RISK_PATTERNS: readonly RiskPattern[] = [
  ...DESTRUCTIVE_COMMANDS,
  ...DESTRUCTIVE_FLAGS,
  ...EXEC_PATTERNS,
  ...NETWORK_PATTERNS,
];

/**
 * Score an operation path and optionally a flag name.
 *
 * Command-style patterns (plain words like `rm`, `push`) and flag-style
 * patterns (dash-prefixed like `--force`, `--url`) never overlap in shape, so
 * the full pattern set can be reused for both op and flag scoring without
 * cross-matching.
 *
 * @param opPath subcommand tokens, e.g. `['remote', 'add']`
 * @param flagName long-form flag, e.g. `--force`; omit to score the op itself
 * @returns deduplicated reason strings, empty when nothing matched
 */
export function scoreRisk(opPath: readonly string[], flagName?: string): string[] {
  const reasons = new Set<string>();
  const tokens = flagName !== undefined ? [flagName] : opPath;
  const patterns =
    flagName !== undefined
      ? [...DESTRUCTIVE_FLAGS, ...EXEC_PATTERNS, ...NETWORK_PATTERNS]
      : [...DESTRUCTIVE_COMMANDS, ...EXEC_PATTERNS, ...NETWORK_PATTERNS];
  for (const token of tokens) {
    for (const { pattern, reason } of patterns) {
      if (pattern.test(token)) reasons.add(reason);
    }
  }
  return [...reasons];
}

/** Categorize existing `risk:` reason strings back into families. */
export function riskCategories(reasons: readonly string[]): RiskCategory[] {
  const categories = new Set<RiskCategory>();
  for (const reason of reasons) {
    const category = reason.split(':')[0] as RiskCategory;
    if (category in RISK_SEVERITY) categories.add(category);
  }
  return [...categories];
}

/** The loudest severity implied by a set of reasons, or undefined when clean. */
export function worstSeverity(reasons: readonly string[]): 'critical' | 'warn' | undefined {
  const categories = riskCategories(reasons);
  if (categories.length === 0) return undefined;
  return categories.some((c) => RISK_SEVERITY[c] === 'critical') ? 'critical' : 'warn';
}
