/** Runs once when the server starts: bad settings stop it here, not on the first sign-in. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { parseEnv } = await import('./lib/env-schema');
  parseEnv(process.env);
}
