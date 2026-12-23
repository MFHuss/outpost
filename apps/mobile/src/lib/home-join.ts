// "I'm in too" on Home (docs/design/your-week-build-plan.md, W6), as the web's joinFromHome.
import { joinsInOneStep, type OneStepEvent } from '@outpost/validation';

/** The API heard the request and said no. A failure on our side, or no answer, is not a no. */
function saidNo(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('status' in error)) return false;
  const status = Number(error.status);
  return status >= 400 && status < 500 && status !== 401 && status !== 429;
}

/**
 * Reads the plan again, then joins it. Home may have been open for hours, and a plan that now
 * costs money, or asks the host first, is never joined by a button that said neither. `refused`
 * means the person is not going; anything without a clear answer is thrown.
 */
export async function joinFromHome(
  read: () => Promise<OneStepEvent>,
  join: () => Promise<{ status: string }>,
  clock: () => Date = () => new Date(),
): Promise<'going' | 'refused'> {
  try {
    const event = await read();
    const status = joinsInOneStep(event, clock())
      ? (await join()).status
      : event.viewer.participationStatus;
    return status === 'going' ? 'going' : 'refused';
  } catch (error) {
    if (saidNo(error)) return 'refused';
    throw error;
  }
}

/**
 * Where the person goes next. THE one place to change when the phone has its own screen after
 * joining (M3): `going` then leads there. `join: 'no'` asks the event page to say it didn't work.
 */
export const pathAfterJoin = (slug: string, answer: 'going' | 'refused') =>
  ({
    pathname: '/e/[slug]',
    params: answer === 'going' ? { slug } : { slug, join: 'no' },
  }) as const;
