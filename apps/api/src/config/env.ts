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
     * Proxies in front of the API whose X-Forwarded-For entries are trusted for
     * the client IP: 1 for the ALB. 0 when nothing sits in front.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),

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
    /** Optional: Expo push access token, if push security is turned on for the project. */
    EXPO_ACCESS_TOKEN: optional,
    /** Google Places (venue search). Unset: search covers venues already in the database. */
    GOOGLE_MAPS_API_KEY: optional,

    /** Photos (ADR 0003 storage notes). Locally MinIO from docker-compose. */
    MEDIA_BUCKET: z.string().default('outpost-media'),
    /** Only for S3-compatible stand-ins (MinIO). Unset in AWS. */
    S3_ENDPOINT: optional,
    /** Where approved images are served: CloudFront in AWS, MinIO locally. */
    MEDIA_PUBLIC_BASE_URL: z.url().default('http://localhost:9000/outpost-media/public'),
    /** CloudFront distribution in front of public/, for removing deleted photos from its cache. */
    MEDIA_CDN_DISTRIBUTION_ID: optional,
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
    if (!env.DATABASE_URL && !(env.DB_HOST && env.DB_NAME && env.DB_USER && env.DB_PASSWORD)) {
      fail('Set DATABASE_URL, or DB_HOST, DB_NAME, DB_USER and DB_PASSWORD');
    }
  });

export type Env = z.infer<typeof schema> & { databaseUrl: string };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid environment:\n${issues.join('\n')}`);
  }
  const env = parsed.data;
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
