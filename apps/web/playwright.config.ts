// Browser suite for the web app (e2e/README.md). Playwright starts the API stack
// (e2e/stack.mjs: API, worker and webhook pump with the fake payment provider)
// and `next start`; Postgres must already be up, migrated and seeded with --dev.
import { defineConfig, devices } from '@playwright/test';
import { TEST_POLICY_TEXTS } from './e2e/support/policies';

const CI = !!process.env.CI;
const API_PORT = Number(process.env.E2E_API_PORT ?? 3101);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const API_URL = `http://localhost:${API_PORT}`;
const APP_URL = `http://localhost:${WEB_PORT}`;
process.env.E2E_API_URL = API_URL;
process.env.E2E_CONTROL_URL = `http://127.0.0.1:${API_PORT + 1}`;

const stackEnv = {
  APP_ENV: 'local',
  AUTH_MODE: 'local',
  PORT: String(API_PORT),
  LOG_LEVEL: 'warn',
  CORS_ORIGINS: APP_URL,
  // The web origin, or the fake payout onboarding fails.
  APP_URL,
  // Local test values only, never a real secret.
  LOCAL_AUTH_SECRET: 'local-only-secret-0123456789abcdef0123456789',
  LOCAL_FIELD_KEY: Buffer.alloc(32, 7).toString('base64'),
  FIELD_ENCRYPTION: 'local',
  MEDIA_MODERATION: 'none',
  PAYMENTS_PROVIDER: 'fake',
  EMAIL_FROM: '',
  // Data export on, for this test stack only. The retention is a test value, not a choice
  // for any environment (OQ-5); the bucket is the in-memory one in e2e/stack-exports.mjs.
  EXPORTS_BUCKET: 'e2e-exports',
  DATA_EXPORT_RETENTION_HOURS: '1',
  DATABASE_URL: process.env.DATABASE_URL ?? 'postgresql://outpost:outpost@localhost:5434/outpost',
};

const phone = {
  ...devices['Pixel 7'],
  viewport: { width: 390, height: 844 },
};

const POLICIES = /policies\.spec\.ts$/;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: CI ? 4 : 3,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: CI
    ? [['github'], ['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: APP_URL,
    locale: 'en-CA',
    timezoneId: 'America/Edmonton',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: POLICIES,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } },
    },
    // Key flows at phone width: the specs tag them @phone.
    { name: 'phone', use: phone, grep: /@phone/, testIgnore: POLICIES },
    // Publishing a policy asks everyone on the stack, so this runs once the rest is done.
    {
      name: 'policies',
      testMatch: POLICIES,
      use: phone,
      dependencies: ['desktop', 'phone'],
    },
  ],
  webServer: [
    {
      command: 'node e2e/stack.mjs',
      url: `${API_URL}/health`,
      env: stackEnv,
      reuseExistingServer: !CI,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: `pnpm exec next start -p ${WEB_PORT}`,
      url: `${APP_URL}/auth/local`,
      // Uploads and recap photos go to the stack's in-memory bucket (e2e/stack-media.mjs).
      env: {
        API_URL,
        APP_URL,
        AUTH_MODE: 'local',
        UPLOAD_ORIGIN: `http://127.0.0.1:${API_PORT + 1}`,
        // The site knows these made-up texts from the start; the API publishes them only when
        // policies.spec.ts says so (`publish-policies` in e2e/stack.mjs).
        LOCAL_POLICY_TEXTS: JSON.stringify(TEST_POLICY_TEXTS),
      },
      reuseExistingServer: !CI,
      timeout: 60_000,
    },
  ],
});
