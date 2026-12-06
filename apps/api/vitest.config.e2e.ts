import { defineConfig } from 'vitest/config';

// e2e suites share one database, so they run one file at a time.
export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
  },
});
