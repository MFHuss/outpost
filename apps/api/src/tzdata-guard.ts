// Imported first by main.ts and worker.ts: stop a deployed process whose time
// zone data predates Alberta's permanent UTC-6 (ADR 0035). On a developer's
// machine it only warns.
import { tzDataProblem } from '@outpost/validation';

const problem = tzDataProblem();
if (problem) {
  if (process.env.NODE_ENV === 'production') throw new Error(problem);
  console.warn(problem);
}
