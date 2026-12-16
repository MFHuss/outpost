import type { Env } from '../config/env.js';

export interface WorkerBackends {
  email: 'ses' | 'file';
  publisher: 'sqs' | 'in_process';
  schedule: 'eventbridge' | 'noop';
}

/** The queues every deployed worker needs (vendors since ADR 0049); payments arrives with its milestone. */
const REQUIRED_QUEUES = [
  'SQS_QUEUE_URL_IDENTITY',
  'SQS_QUEUE_URL_NOTIFICATIONS',
  'SQS_QUEUE_URL_PLATFORM',
  'SQS_QUEUE_URL_VENDORS',
] as const;

/**
 * Picks the worker's email sender, publisher and scheduler. The stand-ins for a
 * developer machine (mail written to .mail/, in-process dispatch, no
 * scheduler) are only ever chosen when APP_ENV=local; anywhere else a missing
 * setting stops the worker at start-up instead of silently sending nothing and
 * writing personal data to disk (security review T08, WRK-10).
 */
export function workerBackends(env: Env): WorkerBackends {
  const local = env.APP_ENV === 'local';
  const queues = REQUIRED_QUEUES.filter((k) => env[k]);
  const anyQueue = queues.length > 0 || !!env.SQS_QUEUE_URL_VENDORS || !!env.SQS_QUEUE_URL_PAYMENTS;
  const eventBridge = !!(
    env.SCHEDULER_GROUP_NAME &&
    env.SCHEDULER_ROLE_ARN &&
    env.SQS_QUEUE_ARN_PLATFORM
  );

  if (!local) {
    const problems: string[] = [];
    if (!env.EMAIL_FROM) problems.push('EMAIL_FROM (verified SES sender)');
    for (const k of REQUIRED_QUEUES) if (!env[k]) problems.push(k);
    if (!eventBridge) {
      problems.push('SCHEDULER_GROUP_NAME, SCHEDULER_ROLE_ARN and SQS_QUEUE_ARN_PLATFORM');
    }
    if (problems.length) {
      throw new Error(
        `Worker configuration is incomplete for APP_ENV=${env.APP_ENV}; development ` +
          `fallbacks are only allowed when APP_ENV=local. Missing: ${problems.join('; ')}`,
      );
    }
  }

  return {
    email: env.EMAIL_FROM ? 'ses' : 'file',
    publisher: anyQueue ? 'sqs' : 'in_process',
    schedule: eventBridge ? 'eventbridge' : 'noop',
  };
}
