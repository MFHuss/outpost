import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  // e2e/ is the Playwright suite (playwright.config.ts), not unit tests.
  test: { exclude: [...configDefaults.exclude, 'e2e/**'] },
  resolve: {
    alias: {
      '@': path('./src'),
      // The marker package throws outside a React server build; tests run on the server.
      'server-only': path('./node_modules/server-only/empty.js'),
    },
  },
});
