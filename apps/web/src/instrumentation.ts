/** Runs once when the server starts: bad settings stop it here, not on the first sign-in. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { parseEnv } = await import('./lib/env-schema');
  parseEnv(process.env);
  // Logged, not thrown: the host picks the Node patch release, and the pages
  // show Calgary times correctly even on old data (ADR 0035).
  const { tzDataProblem } = await import('@outpost/validation');
  const problem = tzDataProblem();
  if (problem) console.error(problem);
}
