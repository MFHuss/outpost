import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

const schema = z
  .object({
    APP_ENV: z.enum(['local', 'dev', 'staging', 'prod']),
    PORT: z.coerce.number().int().default(3001),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    // Either a full URL (local) or parts injected from the RDS managed secret (AWS).
    DATABASE_URL: optional,
    DB_HOST: optional,
    DB_PORT: z.coerce.number().int().default(5432),
    DB_NAME: optional,
    DB_USER: optional,
    DB_PASSWORD: optional,
    /**
     * How the API and worker sign in to Postgres (ADR 0022). `master`: the URL
     * or password above. `iam`: no password; each connection gets an RDS IAM
     * token for DB_USER, signed for DB_REGION.
     */
    DB_AUTH: z.enum(['master', 'iam']).default('master'),
    DB_REGION: optional,

    /**
     * Proxies in front of the API whose X-Forwarded-For entries are trusted for
     * the client IP: 1 for the ALB. 0 when nothing sits in front.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
    /**
     * Shared with the web server, which signs each visitor's address with it
     * (ADR 0058). Unset or empty: the header is ignored and limits count the
     * source address, as before. Trimmed, so a pasted newline does not change
     * it. Never logged.
     */
    VISITOR_ADDRESS_SECRET: z
      .string()
      .optional()
      .transform((v) => v?.trim() || undefined)
      .refine((v) => v === undefined || v.length >= 32, {
        message: 'VISITOR_ADDRESS_SECRET must be at least 32 characters (or empty)',
      }),

    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),

    AUTH_MODE: z.enum(['cognito', 'local']),
    LOCAL_AUTH_SECRET: optional,
    AWS_REGION: z.string().default('ca-west-1'),
    COGNITO_USER_POOL_ID: optional,
    COGNITO_CLIENT_ID: optional,

    SQS_QUEUE_URL_IDENTITY: optional,
    SQS_QUEUE_URL_NOTIFICATIONS: optional,
    SQS_QUEUE_URL_PLATFORM: optional,
    SQS_QUEUE_ARN_PLATFORM: optional,
    SCHEDULER_GROUP_NAME: optional,
    SCHEDULER_ROLE_ARN: optional,

    /** Web origin, for links in emails. */
    APP_URL: z.url().default('http://localhost:3000'),
    /** Verified SES sender. Unset: emails are written to .mail/ and logged. */
    EMAIL_FROM: optional,
    /** Where report alerts go (the founder's inbox until there's a moderation team). */
    OPS_EMAIL: optional,
    /** Expo push access token. Required when APP_ENV is staging or prod; optional elsewhere. */
    EXPO_ACCESS_TOKEN: optional,
    /** Google Places (venue search). Unset: search covers venues already in the database. */
    GOOGLE_MAPS_API_KEY: optional,

    /** Photos (ADR 0003 storage notes). Locally SeaweedFS from docker-compose (ADR 0045). */
    MEDIA_BUCKET: z.string().default('outpost-media'),
    /** Only for S3-compatible stand-ins (SeaweedFS). Unset in AWS. */
    S3_ENDPOINT: optional,
    /** Where approved images are served: CloudFront in AWS, SeaweedFS locally. */
    MEDIA_PUBLIC_BASE_URL: z.url().default('http://localhost:9000/outpost-media/public'),
    /** CloudFront distribution in front of public/, for removing deleted photos from its cache. */
    MEDIA_CDN_DISTRIBUTION_ID: optional,
    /**
     * Private bucket for copies of people's data (ADR 0051). Unset: data export is off
     * and its routes say so (`feature_unavailable`).
     */
    EXPORTS_BUCKET: optional,
    /**
     * How long a copy of someone's data is kept before it is deleted, in hours. The
     * owner decides it (open-questions.md, OQ-5), so there is no default: unset, data
     * export is off and its routes answer `export_retention_unset`.
     */
    DATA_EXPORT_RETENTION_HOURS: z
      .union([
        z.literal(''),
        z.coerce
          .number()
          .int()
          .min(1)
          .max(24 * 30),
      ])
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    /** rekognition in AWS; none only on a developer machine. */
    MEDIA_MODERATION: z.enum(['rekognition', 'none']).default('rekognition'),
    /**
     * Encrypts private identity interests (ADR 0008): kms in AWS, local on a
     * developer machine. Unset: the private-interests feature is unavailable.
     */
    FIELD_ENCRYPTION: z
      .enum(['kms', 'local', ''])
      .optional()
      .transform((v) => v || undefined),
    FIELD_ENCRYPTION_KEY_ID: optional,
    /** 32 bytes, base64. Local only. */
    LOCAL_FIELD_KEY: optional,
    SQS_QUEUE_URL_VENDORS: optional,
    SQS_QUEUE_URL_PAYMENTS: optional,

    /**
     * Payments (M3, ADR 0030). `stripe` in deployed environments once the account
     * exists; `fake` (in memory, for tests and a developer machine) only when
     * APP_ENV=local; `none` turns paid events off, and is the default.
     */
    PAYMENTS_PROVIDER: z.enum(['stripe', 'fake', 'none']).default('none'),
    /**
     * Asking venues to hold the space (ADR 0049). Unset: `on` when APP_ENV=local,
     * else `off`. Off refuses new requests only; existing ones still finish.
     */
    VENUE_REQUESTS: z.enum(['on', 'off']).optional(),
    /** Secret API key (sk_test_... in test mode). Never logged. */
    STRIPE_SECRET_KEY: optional,
    /** Signing secret of the webhook endpoint (whsec_...). */
    STRIPE_WEBHOOK_SECRET: optional,
    /** Only for stripe-mock in CI, e.g. http://localhost:12111. Unset: Stripe's API. */
    STRIPE_API_BASE: optional,
    /** Signs the fake provider's webhooks, so they go through the same check. Local only. */
    FAKE_WEBHOOK_SECRET: z.string().default('whsec_fake_local_only_0123456789abcdef'),
    /** Outpost's service fee, added on top of the host's price (basis points). A placeholder. */
    PAYMENTS_SERVICE_FEE_BPS: z.coerce.number().int().min(0).max(5000).default(1000),
    /** Early payout (ADR 0014): share of the host's amount, in basis points. */
    PAYOUT_EARLY_SHARE_BPS: z.coerce.number().int().min(0).max(10000).default(5000),
    /** Early payout cap per event, in cents. */
    PAYOUT_EARLY_CAP_CENTS: z.coerce.number().int().min(0).default(50000),
    /** Completed paid events a host needs before early payout. */
    PAYOUT_EARLY_MIN_EVENTS: z.coerce.number().int().min(0).default(2),
    /** Business days from capture until the funds can be transferred (UNVERIFIED: about 3 in Canada). */
    PAYOUT_FUNDS_DELAY_BUSINESS_DAYS: z.coerce.number().int().min(0).max(30).default(3),
    /** Days after the event before the final payout (the dispute buffer). */
    PAYOUT_DISPUTE_BUFFER_DAYS: z.coerce.number().int().min(0).max(120).default(7),
  })
  .superRefine((env, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });

    // Local test tokens must never be accepted by a deployed environment.
    if (env.AUTH_MODE === 'local' && env.APP_ENV !== 'local') {
      fail('AUTH_MODE=local is only allowed when APP_ENV=local');
    }
    if (env.AUTH_MODE === 'local' && (env.LOCAL_AUTH_SECRET?.length ?? 0) < 32) {
      fail('LOCAL_AUTH_SECRET must be at least 32 characters');
    }
    if (env.AUTH_MODE === 'cognito' && (!env.COGNITO_USER_POOL_ID || !env.COGNITO_CLIENT_ID)) {
      fail('COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID are required when AUTH_MODE=cognito');
    }
    // Without the token, anyone who learns a device's push token can send it pushes
    // that look like Outpost's (mobile review MOB-9).
    if ((env.APP_ENV === 'staging' || env.APP_ENV === 'prod') && !env.EXPO_ACCESS_TOKEN) {
      fail('EXPO_ACCESS_TOKEN is required when APP_ENV is staging or prod');
    }
    if (env.MEDIA_MODERATION === 'none' && env.APP_ENV !== 'local') {
      fail('MEDIA_MODERATION=none is only allowed when APP_ENV=local');
    }
    if (env.FIELD_ENCRYPTION === 'local' && env.APP_ENV !== 'local') {
      fail('FIELD_ENCRYPTION=local is only allowed when APP_ENV=local');
    }
    if (
      env.FIELD_ENCRYPTION === 'local' &&
      Buffer.from(env.LOCAL_FIELD_KEY ?? '', 'base64').length !== 32
    ) {
      fail('LOCAL_FIELD_KEY must be 32 bytes, base64-encoded');
    }
    if (env.FIELD_ENCRYPTION === 'kms' && !env.FIELD_ENCRYPTION_KEY_ID) {
      fail('FIELD_ENCRYPTION_KEY_ID is required when FIELD_ENCRYPTION=kms');
    }
    if (env.PAYMENTS_PROVIDER === 'fake' && env.APP_ENV !== 'local') {
      fail('PAYMENTS_PROVIDER=fake is only allowed when APP_ENV=local');
    }
    if (
      env.PAYMENTS_PROVIDER === 'stripe' &&
      (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET)
    ) {
      fail(
        'STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are required when PAYMENTS_PROVIDER=stripe',
      );
    }
    if (env.STRIPE_API_BASE && env.APP_ENV !== 'local') {
      fail('STRIPE_API_BASE (stripe-mock) is only allowed when APP_ENV=local');
    }
    if (env.DB_AUTH === 'iam') {
      if (!(env.DB_HOST && env.DB_NAME && env.DB_USER && env.DB_REGION)) {
        fail('DB_AUTH=iam needs DB_HOST, DB_NAME, DB_USER and DB_REGION');
      }
      // Refuse a mix rather than guess which one wins.
      if (env.DATABASE_URL || env.DB_PASSWORD) {
        fail('DB_AUTH=iam does not use DATABASE_URL or DB_PASSWORD; unset them');
      }
    } else if (
      !env.DATABASE_URL &&
      !(env.DB_HOST && env.DB_NAME && env.DB_USER && env.DB_PASSWORD)
    ) {
      fail('Set DATABASE_URL, or DB_HOST, DB_NAME, DB_USER and DB_PASSWORD');
    }
  });

/** `databaseUrl` is undefined when DB_AUTH=iam: there is no URL to build without a password. */
export type Env = Omit<z.infer<typeof schema>, 'VENUE_REQUESTS'> & {
  databaseUrl: string | undefined;
  VENUE_REQUESTS: 'on' | 'off';
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid environment:\n${issues.join('\n')}`);
  }
  const env = {
    ...parsed.data,
    VENUE_REQUESTS: parsed.data.VENUE_REQUESTS ?? (parsed.data.APP_ENV === 'local' ? 'on' : 'off'),
  } as const;
  if (env.DB_AUTH === 'iam') return { ...env, databaseUrl: undefined };
  const databaseUrl =
    env.DATABASE_URL ??
    `postgresql://${encodeURIComponent(env.DB_USER!)}:${encodeURIComponent(env.DB_PASSWORD!)}` +
      // The image trusts the RDS CA bundle through NODE_EXTRA_CA_CERTS (see Dockerfile).
      `@${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME}?sslmode=verify-full`;
  return { ...env, databaseUrl };
}

/**
 * For one-off scripts (seed, operator CLI) that only talk to the database: they
 * don't need auth, queues or media settings, so they don't validate them.
 */
export function databaseUrlFromEnv(source: NodeJS.ProcessEnv = process.env): string {
  if (source.DATABASE_URL) return source.DATABASE_URL;
  const { DB_HOST, DB_PORT = '5432', DB_NAME, DB_USER, DB_PASSWORD } = source;
  if (!DB_HOST || !DB_NAME || !DB_USER || !DB_PASSWORD) {
    throw new Error('Set DATABASE_URL, or DB_HOST, DB_NAME, DB_USER and DB_PASSWORD');
  }
  return (
    `postgresql://${encodeURIComponent(DB_USER)}:${encodeURIComponent(DB_PASSWORD)}` +
    `@${DB_HOST}:${DB_PORT}/${DB_NAME}?sslmode=verify-full`
  );
}

export const ENV = Symbol('ENV');
