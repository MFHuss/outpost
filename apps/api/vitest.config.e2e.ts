import { defineConfig } from 'vitest/config';

// e2e suites share one database, so they run one file at a time.
export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
    // The default, rekognition, refuses to start without a region (ADR 0063).
    env: { MEDIA_MODERATION: 'none' },
    // A test that makes a few dozen requests against a real database needs more
    // than the 5 s unit default on a slow runner. Work that grows with the shared
    // database is scoped to the test's own rows instead (E024).
    testTimeout: 30_000,
  },
});
