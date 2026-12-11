import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@': path('./src'),
      // The marker package throws outside a React server build; tests run on the server.
      'server-only': path('./node_modules/server-only/empty.js'),
    },
  },
});
