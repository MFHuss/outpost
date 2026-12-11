import 'server-only';
import { parseEnv, type WebEnv } from './env-schema';

export type { WebEnv };

let cached: WebEnv | undefined;

/** Read lazily so `next build` works without runtime settings. */
export function env(): WebEnv {
  cached ??= parseEnv(process.env);
  return cached;
}
