import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Child-process and stdio MCP handshakes are slower than unit tests,
    // especially on Windows where spawn is expensive.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // Tests that drive the stdio server spawn real processes; keep the
    // worker count low so timing-sensitive specs stay deterministic.
    pool: 'forks',
    poolOptions: {
      forks: { singleFork: true },
    },
    restoreMocks: true,
  },
});
