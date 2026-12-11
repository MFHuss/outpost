import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The id of the outbox message the worker is handling right now, so the
 * notifier can key each delivery on it without every handler passing it along
 * (security review WRK-3). Undefined outside the dispatcher (scheduled jobs).
 */
const current = new AsyncLocalStorage<{ messageId: string }>();

export function withMessage<T>(messageId: string, run: () => Promise<T>): Promise<T> {
  return current.run({ messageId }, run);
}

export function currentMessageId(): string | undefined {
  return current.getStore()?.messageId;
}
