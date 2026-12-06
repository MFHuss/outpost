import 'server-only';
import { z } from 'zod';

const schema = z
  .object({
    API_URL: z.url(),
    APP_URL: z.url(),
    AUTH_MODE: z.enum(['local', 'cognito']),
    COGNITO_DOMAIN: z.url().optional(),
    COGNITO_CLIENT_ID: z.string().min(1).optional(),
  })
  .refine((e) => e.AUTH_MODE === 'local' || (e.COGNITO_DOMAIN && e.COGNITO_CLIENT_ID), {
    message: 'COGNITO_DOMAIN and COGNITO_CLIENT_ID are required when AUTH_MODE=cognito',
  });

export type WebEnv = z.infer<typeof schema>;

let cached: WebEnv | undefined;

/** Read lazily so `next build` works without runtime settings. */
export function env(): WebEnv {
  cached ??= schema.parse({
    API_URL: process.env.API_URL,
    APP_URL: process.env.APP_URL,
    AUTH_MODE: process.env.AUTH_MODE,
    COGNITO_DOMAIN: process.env.COGNITO_DOMAIN || undefined,
    COGNITO_CLIENT_ID: process.env.COGNITO_CLIENT_ID || undefined,
  });
  return cached;
}
