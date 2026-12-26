import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    testTimeout: 20000, hookTimeout: 20000, pool: 'forks',
    sequence: { concurrent: false },
    // Two suites (cli, daemon) start a real daemon on the fixed port 6500,
    // so files must never run in parallel.
    fileParallelism: false,
  },
});
