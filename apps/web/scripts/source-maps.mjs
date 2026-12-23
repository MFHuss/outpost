// Runs after `next build` (ADR 0064). With SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT set it
// uploads the browser source maps to Sentry. Then, always, it deletes every map from the files
// the site serves: a map is our source, and /_next/static is public.
import { execFileSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STATIC = fileURLToPath(new URL('../.next/static', import.meta.url));
// Pinned exactly: it runs with the token. Bump deliberately.
const CLI = '@sentry/cli@4.9.0';

const maps = () => readdirSync(STATIC, { recursive: true }).filter((f) => f.endsWith('.map'));

const { SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT } = process.env;
try {
  if (SENTRY_AUTH_TOKEN?.trim() && maps().length > 0) {
    if (!SENTRY_ORG || !SENTRY_PROJECT) throw new Error('SENTRY_ORG or SENTRY_PROJECT is not set');
    // On Windows npx is a .cmd file, which needs a shell. No argument comes from outside.
    const run = (...args) =>
      execFileSync('npx', ['--yes', CLI, 'sourcemaps', ...args], {
        cwd: fileURLToPath(new URL('../.next', import.meta.url)),
        stdio: 'inherit',
        shell: process.platform === 'win32',
      });
    run('inject', 'static');
    run('upload', 'static');
  }
} catch (error) {
  // Reports still arrive without maps, with minified names. Not worth a failed deploy.
  console.warn(`Source maps were not uploaded: ${error.message}`);
} finally {
  for (const file of maps()) rmSync(join(STATIC, file));
}
