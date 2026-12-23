import { z } from 'zod';
import { reportingOrigin } from '@outpost/error-reporting';

function isLoopback(url: string): boolean {
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

const schema = z
  .object({
    API_URL: z.url(),
    APP_URL: z.url(),
    AUTH_MODE: z.enum(['local', 'cognito']),
    COGNITO_DOMAIN: z.url().optional(),
    COGNITO_CLIENT_ID: z.string().min(1).optional(),
    // Needed to check the ID token's signature and issuer at sign-in.
    COGNITO_USER_POOL_ID: z
      .string()
      .regex(/^[\w-]+_[0-9a-zA-Z]+$/)
      .optional(),
    API_TOKEN_USE: z.enum(['id', 'access']).default('id'),
    // Error reports (ADR 0065). Checked here so a mistyped one stops the server, not silently off.
    NEXT_PUBLIC_SENTRY_DSN: z
      .string()
      .refine(reportingOrigin, 'NEXT_PUBLIC_SENTRY_DSN must be https://<key>@<host>/<number>')
      .optional(),
    // Shown on the privacy page and in settings only when set (SOC-APP-19).
    PRIVACY_CONTACT_EMAIL: z.email().optional(),
    // Shared with the API; signs the visitor's address on each call (ADR 0058).
    VISITOR_ADDRESS_SECRET: z
      .string()
      .min(32, 'VISITOR_ADDRESS_SECRET must be at least 32 characters (or empty)')
      .optional(),
    // The APP_ENV of the API this server calls; signed too, so dev's headers fail on staging.
    VISITOR_ADDRESS_ENV: z.enum(['local', 'dev', 'staging', 'prod']).optional(),
    // Browser tests only: made-up policy texts, as JSON (e2e/support/policies.ts).
    LOCAL_POLICY_TEXTS: z.string().optional(),
  })
  // Real texts are reviewed files in src/content/policies (ADR 0052), never a setting.
  .refine((e) => !e.LOCAL_POLICY_TEXTS || e.AUTH_MODE === 'local', {
    message: 'LOCAL_POLICY_TEXTS is only allowed when AUTH_MODE=local',
  })
  .refine((e) => !e.VISITOR_ADDRESS_SECRET || e.VISITOR_ADDRESS_ENV, {
    message: "VISITOR_ADDRESS_ENV (the API's APP_ENV) is required with VISITOR_ADDRESS_SECRET",
  })
  .refine(
    (e) =>
      e.AUTH_MODE === 'local' ||
      (e.COGNITO_DOMAIN && e.COGNITO_CLIENT_ID && e.COGNITO_USER_POOL_ID),
    {
      message:
        'COGNITO_DOMAIN, COGNITO_CLIENT_ID and COGNITO_USER_POOL_ID are required when AUTH_MODE=cognito',
    },
  )
  // Mirrors the API, which refuses local sign-in outside APP_ENV=local.
  .refine((e) => e.AUTH_MODE !== 'local' || isLoopback(e.APP_URL), {
    message: 'AUTH_MODE=local is only allowed when APP_URL is on localhost',
  })
  // An http APP_URL would silently drop Secure from the session cookies.
  .refine((e) => e.APP_URL.startsWith('https://') || isLoopback(e.APP_URL), {
    message: 'APP_URL must use https (http is allowed on localhost only)',
  });

export type WebEnv = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): WebEnv {
  return schema.parse({
    API_URL: source.API_URL,
    APP_URL: source.APP_URL,
    AUTH_MODE: source.AUTH_MODE,
    COGNITO_DOMAIN: source.COGNITO_DOMAIN || undefined,
    COGNITO_CLIENT_ID: source.COGNITO_CLIENT_ID || undefined,
    COGNITO_USER_POOL_ID: source.COGNITO_USER_POOL_ID || undefined,
    API_TOKEN_USE: source.API_TOKEN_USE || undefined,
    NEXT_PUBLIC_SENTRY_DSN: source.NEXT_PUBLIC_SENTRY_DSN?.trim() || undefined,
    PRIVACY_CONTACT_EMAIL: source.PRIVACY_CONTACT_EMAIL?.trim() || undefined,
    // Trimmed, so a pasted newline does not change or switch off the secret.
    VISITOR_ADDRESS_SECRET: source.VISITOR_ADDRESS_SECRET?.trim() || undefined,
    VISITOR_ADDRESS_ENV: source.VISITOR_ADDRESS_ENV?.trim() || undefined,
    LOCAL_POLICY_TEXTS: source.LOCAL_POLICY_TEXTS || undefined,
  });
}
