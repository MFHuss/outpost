import { SERVICE_FEE_BPS_MAX } from '@outpost/validation';
import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

/** The web app on a developer machine. Only used when APP_ENV=local. */
export const LOCAL_APP_URL = 'http://localhost:3000';
const LOCAL_MEDIA_PUBLIC_BASE_URL = 'http://localhost:9000/outpost-media/public';

/**
 * Where photos may be checked: the US regions that offer Rekognition's
 * DetectModerationLabels. No Canadian region does
 * (https://docs.aws.amazon.com/general/latest/gr/rekognition.html, read
 * 2026-12-22), and the owner agreed to the US only (ADR 0063), which is also what
 * people are told (`dataExport.companies`). The same list as
 * `media_moderation_region` in infra/modules/environment/variables.tf.
 */
const MODERATION_REGIONS = ['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2'] as const;

/**
 * `value` as a URL when it is an origin and nothing more: http(s), a host and
 * an optional port, at most a trailing slash. No user name or password, path,
 * query or fragment, because links are built from it in several ways (B032).
 * The same rule as `app_url` in infra/modules/environment/variables.tf.
 */
export function parseOrigin(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  // `@`, `?` and `#` with nothing after them parse to empty parts: refuse the characters.
  if (/[@?#]/.test(value) || url.pathname !== '/') return null;
  return url;
}

/**
 * A host that people can reach: not localhost (with or without a trailing dot,
 * or under .localhost) and not an IP address, which covers loopback and
 * private ranges. The URL parser has already lowercased the host and turned
 * forms like 0x7f.1 into dotted IPv4.
 */
export function isPublicHost(hostname: string): boolean {
  const host = hostname.replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  return !host.startsWith('[') && !/^[0-9.]+$/.test(host);
}

/** The database settings, shared by `loadEnv` and `databaseEnv`. */
const databaseFields = {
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
};

type DatabaseSettings = z.infer<z.ZodObject<typeof databaseFields>>;

function checkDatabase(env: DatabaseSettings, fail: (message: string) => void) {
  if (env.DB_AUTH === 'iam') {
    if (!(env.DB_HOST && env.DB_NAME && env.DB_USER && env.DB_REGION)) {
      fail('DB_AUTH=iam needs DB_HOST, DB_NAME, DB_USER and DB_REGION');
    }
    // Refuse a mix rather than guess which one wins.
    if (env.DATABASE_URL || env.DB_PASSWORD) {
      fail('DB_AUTH=iam does not use DATABASE_URL or DB_PASSWORD; unset them');
    }
  } else if (!env.DATABASE_URL && !(env.DB_HOST && env.DB_NAME && env.DB_USER && env.DB_PASSWORD)) {
    fail('Set DATABASE_URL, or DB_HOST, DB_NAME, DB_USER and DB_PASSWORD');
  }
}

/** Undefined when DB_AUTH=iam: there is no URL to build without a password. */
function databaseUrlOf(env: DatabaseSettings): string | undefined {
  if (env.DB_AUTH === 'iam') return undefined;
  return (
    env.DATABASE_URL ??
    `postgresql://${encodeURIComponent(env.DB_USER!)}:${encodeURIComponent(env.DB_PASSWORD!)}` +
      // The image trusts the RDS CA bundle through NODE_EXTRA_CA_CERTS (see Dockerfile).
      `@${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME}?sslmode=verify-full`
  );
}

const databaseSchema = z
  .object(databaseFields)
  .superRefine((env, ctx) =>
    checkDatabase(env, (message) => ctx.addIssue({ code: 'custom', message })),
  );

export type DatabaseEnv = DatabaseSettings & { databaseUrl: string | undefined };

/** Names the settings that are wrong, never their values. */
function invalidEnvironment(error: z.ZodError): Error {
  const issues = error.issues.map((i) => `  ${i.path.join('.') || 'env'}: ${i.message}`);
  return new Error(`Invalid environment:\n${issues.join('\n')}`);
}

const schema = z
  .object({
    APP_ENV: z.enum(['local', 'dev', 'staging', 'prod']),
    PORT: z.coerce.number().int().default(3001),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    ...databaseFields,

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

    /**
     * Web origin, for links in emails, calendar files and payout onboarding.
     * Required outside APP_ENV=local, where it defaults to LOCAL_APP_URL (B032).
     * Checked in the refinement below, so a bad value is reported with the other
     * problems and never printed. loadEnv keeps the origin with no trailing slash.
     */
    APP_URL: optional,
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
    MEDIA_PUBLIC_BASE_URL: z.url().default(LOCAL_MEDIA_PUBLIC_BASE_URL),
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
     * AWS region that checks photos (ADR 0063). It sends them out of Canada, so it
     * is always set on purpose: no default, and required unless APP_ENV=local.
     */
    MEDIA_MODERATION_REGION: z
      .enum([...MODERATION_REGIONS, ''])
      .optional()
      .transform((v) => v || undefined),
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
    /** Signing secret of the webhook endpoint for our own account's events (whsec_...). Never logged. */
    STRIPE_WEBHOOK_SECRET: optional,
    /**
     * Signing secret of the second endpoint, for events of hosts' payout accounts
     * ("Connected accounts" in Stripe). Without it `account.updated` is refused,
     * and a host's status changes only when they press "Check again". Never logged.
     */
    STRIPE_CONNECT_WEBHOOK_SECRET: optional,
    /** Only for stripe-mock in CI, e.g. http://localhost:12111. Unset: Stripe's API. */
    STRIPE_API_BASE: optional,
    /** Signs the fake provider's webhooks, so they go through the same check. Local only. */
    FAKE_WEBHOOK_SECRET: z.string().default('whsec_fake_local_only_0123456789abcdef'),
    /** Outpost's service fee, added on top of the host's price (basis points). A placeholder. */
    PAYMENTS_SERVICE_FEE_BPS: z.coerce.number().int().min(0).max(SERVICE_FEE_BPS_MAX).default(1000),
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
    // Settings Terraform always passes to a deployed task. Missing, they would
    // not stop the API: links would point at a laptop, or a feature or a
    // protection would quietly be off (B032).
    if (env.APP_ENV !== 'local') {
      if (!env.APP_URL) {
        fail('APP_URL is required unless APP_ENV=local (links in emails would point at localhost)');
      }
      if (!env.FIELD_ENCRYPTION) fail('FIELD_ENCRYPTION is required unless APP_ENV=local');
      // Terraform sets both together; without the id, deleted photos stay in the CDN cache.
      if (
        env.MEDIA_PUBLIC_BASE_URL !== LOCAL_MEDIA_PUBLIC_BASE_URL &&
        !env.MEDIA_CDN_DISTRIBUTION_ID
      ) {
        fail(
          'MEDIA_CDN_DISTRIBUTION_ID is required with MEDIA_PUBLIC_BASE_URL unless APP_ENV=local',
        );
      }
    }
    if (env.APP_URL) {
      const url = parseOrigin(env.APP_URL);
      if (!url) {
        fail(
          'APP_URL must be an origin only: http(s), a host and an optional port, with no user name, path, query or fragment',
        );
      } else if (
        // Dev is a deployed AWS environment too: its emails reach real inboxes.
        env.APP_ENV !== 'local' &&
        (url.protocol !== 'https:' || !isPublicHost(url.hostname))
      ) {
        fail(
          'APP_URL must be a public https origin (not localhost or an IP address) unless APP_ENV=local',
        );
      }
    }
    if (env.MEDIA_MODERATION === 'none' && env.APP_ENV !== 'local') {
      fail('MEDIA_MODERATION=none is only allowed when APP_ENV=local');
    }
    // Without it every upload would wait for a check that can never run (ADR 0063).
    if (!env.MEDIA_MODERATION_REGION && env.APP_ENV !== 'local') {
      fail(
        'MEDIA_MODERATION_REGION is required unless APP_ENV=local: the US region that checks photos, ' +
          'because no Canadian region offers the check (ADR 0063)',
      );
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
    checkDatabase(env, fail);
  });

/** `databaseUrl` is undefined when DB_AUTH=iam: there is no URL to build without a password. */
export type Env = Omit<z.infer<typeof schema>, 'APP_URL' | 'VENUE_REQUESTS'> & {
  APP_URL: string;
  databaseUrl: string | undefined;
  VENUE_REQUESTS: 'on' | 'off';
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) throw invalidEnvironment(parsed.error);
  const env = {
    ...parsed.data,
    // Only APP_ENV=local gets here without APP_URL (see the refinement above).
    // The origin has no trailing slash, so `${APP_URL}/e/...` never doubles it.
    APP_URL: parsed.data.APP_URL ? parseOrigin(parsed.data.APP_URL)!.origin : LOCAL_APP_URL,
    VENUE_REQUESTS: parsed.data.VENUE_REQUESTS ?? (parsed.data.APP_ENV === 'local' ? 'on' : 'off'),
  } as const;
  return { ...env, databaseUrl: databaseUrlOf(env) };
}

/**
 * For one-off scripts (seed, operator commands) that only talk to the database:
 * the database settings under the same rules as `loadEnv`, and nothing else, so
 * they run where auth, queues and media are not configured (the migrate task).
 */
export function databaseEnv(source: NodeJS.ProcessEnv = process.env): DatabaseEnv {
  const parsed = databaseSchema.safeParse(source);
  if (!parsed.success) throw invalidEnvironment(parsed.error);
  return { ...parsed.data, databaseUrl: databaseUrlOf(parsed.data) };
}

export const ENV = Symbol('ENV');
