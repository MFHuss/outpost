import type { Message } from '@aws-sdk/client-sqs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PinoLogger } from 'nestjs-pino';
import { parseEnvelope } from '../outbox/messages.js';
import { CLAIM_TIMEOUT_SECONDS, Dispatcher, HEARTBEAT_SECONDS } from './dispatcher.js';
import { NEWER_WORKER_DELAY_SECONDS, NewerWorkerNeeded } from './newer-worker.js';
import { communityEventPartId } from './notifier.js';
import { backoffSeconds, MAX_BACKOFF_SECONDS } from './outbox-relay.js';
import {
  BATCH_HOLD_SECONDS,
  QUEUE_VISIBILITY_TIMEOUT_SECONDS,
  SqsConsumer,
  VISIBILITY_CALL_TIMEOUT_MS,
} from './sqs-consumer.js';

// Security review WRK-11: a malformed message is dropped once, not retried
// until the dead-letter queue, and never reaches a handler.
const good = {
  id: '01939a5e-0000-7000-8000-000000000001',
  type: 'notifications.warning',
  aggregateType: 'user',
  aggregateId: '01939a5e-0000-7000-8000-000000000002',
  payload: { userId: '01939a5e-0000-7000-8000-000000000002' },
  createdAt: '2026-12-11T00:00:00.000Z',
};

describe('parseEnvelope', () => {
  it('accepts a well-formed envelope', () => {
    const parsed = parseEnvelope(JSON.stringify(good));
    expect(parsed).toEqual({ ok: true, envelope: good });
  });

  it('F006: accepts a community event part, whose id is worked out from the first message', () => {
    const after = '01939a5e-0000-7000-8000-000000000009';
    const id = communityEventPartId(good.id, after);
    expect(id).toBe(communityEventPartId(good.id, after));
    expect(id).not.toBe(communityEventPartId(good.id, good.aggregateId));
    const part = {
      ...good,
      id,
      type: 'notifications.community_event_part',
      payload: { eventId: good.aggregateId, origin: good.id, after },
    };
    expect(parseEnvelope(JSON.stringify(part))).toEqual({ ok: true, envelope: part });
  });

  it.each([
    ['not JSON', '{'],
    ['an unknown type', JSON.stringify({ ...good, type: 'identity.make_admin' })],
    ['a payload of the wrong shape', JSON.stringify({ ...good, payload: { userId: 7 } })],
    [
      'an identity message without the account it is about',
      JSON.stringify({
        ...good,
        type: 'identity.user_deleted',
        payload: { cognitoUsername: 'someone' },
      }),
    ],
  ])('refuses %s', (_name, body) => {
    expect(parseEnvelope(body).ok).toBe(false);
  });
});

describe('SqsConsumer.handle', () => {
  function consumer() {
    const sent: unknown[] = [];
    const dispatched: unknown[] = [];
    const client = { send: async (c: unknown) => void sent.push(c) };
    const dispatcher = { dispatch: async (e: unknown) => void dispatched.push(e) };
    const logger = { error: () => {}, warn: () => {} };
    const c = new SqsConsumer(
      client as never,
      'https://sqs.example/queue',
      dispatcher as unknown as Dispatcher,
      logger as unknown as PinoLogger,
    );
    return { c, sent, dispatched };
  }

  it('deletes a malformed message without dispatching it', async () => {
    const { c, sent, dispatched } = consumer();
    await c.handle({ MessageId: 'm1', ReceiptHandle: 'r1', Body: '{"type":"nope"}' } as Message);
    expect(dispatched).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  /** What the consumer asked of SQS: command names and visibility timeouts. */
  const calls = (sent: unknown[]) =>
    sent.map((s) => {
      const cmd = s as { constructor: { name: string }; input: { VisibilityTimeout?: number } };
      return [cmd.constructor.name, cmd.input.VisibilityTimeout];
    });
  const leftForLater = [['ChangeMessageVisibilityCommand', NEWER_WORKER_DELAY_SECONDS]];

  it('leaves a well-formed message of an unknown type on the queue, for a newer worker', async () => {
    const { c, sent, dispatched } = consumer();
    const body = JSON.stringify({ ...good, type: 'notifications.added_next_release' });
    expect(parseEnvelope(body)).toMatchObject({ ok: false, retry: true });
    await c.handle({ MessageId: 'm3', ReceiptHandle: 'r3', Body: body } as Message);
    expect(dispatched).toEqual([]);
    expect(calls(sent)).toEqual(leftForLater);
  });

  // F013: a payment notice added in the release being rolled out reaches a
  // worker on the release before it. It is left for a newer worker, not dropped.
  const payment = (payload: Record<string, unknown>) =>
    JSON.stringify({ ...good, type: 'notifications.payment', payload });
  const participationId = '01939a5e-0000-7000-8000-000000000003';

  it('F013: leaves a known type with a value this build does not know for a newer worker', async () => {
    const body = payment({ participationId, notice: 'added_next_release' });
    expect(parseEnvelope(body)).toMatchObject({ ok: false, retry: true });
    const { c, sent, dispatched } = consumer();
    await c.handle({ MessageId: 'm4', ReceiptHandle: 'r4', Body: body } as Message);
    expect(dispatched).toEqual([]);
    expect(calls(sent)).toEqual(leftForLater);
  });

  it.each([
    ['a field of the wrong type', { participationId: 7, notice: 'hold_failed' }],
    ['a missing field', { notice: 'hold_failed' }],
    ['an unknown value next to a bad field', { participationId: 'x', notice: 'added_later' }],
  ])('F013: still drops a payload with %s at once', async (_name, payload) => {
    const body = payment(payload);
    const parsed = parseEnvelope(body);
    expect(parsed.ok).toBe(false);
    expect(parsed).not.toHaveProperty('retry');
    const { c, sent } = consumer();
    await c.handle({ MessageId: 'm5', ReceiptHandle: 'r5', Body: body } as Message);
    expect(calls(sent)).toEqual([['DeleteMessageCommand', undefined]]);
  });

  it('F005: leaves a message whose handler needs a newer worker on the queue', async () => {
    const { c, sent } = consumer();
    const dispatcher = {
      dispatch: async () => {
        throw new NewerWorkerNeeded('job kind pay_added_later');
      },
    };
    Object.assign(c, { dispatcher });
    await c.handle({ MessageId: 'm6', ReceiptHandle: 'r6', Body: JSON.stringify(good) } as Message);
    expect(calls(sent)).toEqual(leftForLater);
  });

  it('dispatches a good message, then deletes it', async () => {
    const { c, sent, dispatched } = consumer();
    await c.handle({ MessageId: 'm2', ReceiptHandle: 'r2', Body: JSON.stringify(good) } as Message);
    expect(dispatched).toEqual([good]);
    expect(sent).toHaveLength(1);
  });
});

// B078: a claim must lapse before the queue's redeliveries run out, or a message
// whose worker died goes to the dead-letter queue instead of being taken over.
describe('claim lease and queue redelivery', () => {
  const infra = (file: string) =>
    readFileSync(
      fileURLToPath(new URL(`../../../../infra/modules/${file}`, import.meta.url)),
      'utf8',
    );
  const defaultOf = (name: string) => {
    const m = new RegExp(`variable "${name}"[\\s\\S]*?default\\s*=\\s*(\\d+)`).exec(
      infra('queues/variables.tf'),
    );
    return Number(m?.[1]);
  };

  it('fits the queue settings in infra/', () => {
    const visibility = defaultOf('visibility_timeout_seconds');
    expect(QUEUE_VISIBILITY_TIMEOUT_SECONDS).toBe(visibility);
    // The environment uses the module defaults; an override must update the constants.
    const env = infra('environment/main.tf');
    expect(env).not.toMatch(/visibility_timeout_seconds|max_receive_count/);
    // The first redelivery after a crash finds the claim lapsed and takes it over.
    expect(CLAIM_TIMEOUT_SECONDS).toBeLessThan(visibility);
    // A live worker renews well before its claim or the visibility runs out.
    expect(HEARTBEAT_SECONDS * 2).toBeLessThan(CLAIM_TIMEOUT_SECONDS);
    expect(defaultOf('max_receive_count')).toBeGreaterThanOrEqual(2);
  });

  it('renews the claim and the visibility while a handler runs, and stops after', async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      const renewals: unknown[] = [];
      const prisma = {
        $queryRaw: async () => [{ id: good.id }],
        $executeRaw: async () => void renewals.push('claim'),
        processedMessage: { update: async () => {}, deleteMany: async () => {} },
      };
      const notifier = { warning: () => new Promise<void>((r) => (finish = r)) };
      const stub = {} as never;
      const d = new Dispatcher(
        prisma as never,
        stub,
        notifier as never,
        stub,
        stub,
        stub,
        stub,
        stub,
        stub,
        stub,
        stub,
        stub,
        { handlers: () => ({}) } as never,
      );
      const heartbeat = vi.fn(async () => {});
      const done = d.dispatch(good as never, { heartbeat });
      await vi.advanceTimersByTimeAsync(HEARTBEAT_SECONDS * 2 * 1000 + 10);
      expect(heartbeat).toHaveBeenCalledTimes(2);
      expect(renewals).toHaveLength(2);
      finish();
      await done;
      await vi.advanceTimersByTimeAsync(HEARTBEAT_SECONDS * 3 * 1000);
      expect(heartbeat).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // C007: a message waiting in a batch behind slow ones must stay hidden from
  // the receive on, not only once its own handler has started.
  it('keeps every message of a batch hidden from the receive until it is done', async () => {
    vi.useFakeTimers();
    try {
      const visibility: { handle: unknown; seconds: unknown; at: number }[] = [];
      let received = false;
      const client = {
        send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
          if (cmd.constructor.name === 'ChangeMessageVisibilityCommand') {
            visibility.push({
              handle: cmd.input.ReceiptHandle,
              seconds: cmd.input.VisibilityTimeout,
              at: Date.now(),
            });
          }
          if (cmd.constructor.name !== 'ReceiveMessageCommand') return {};
          if (received) return new Promise(() => {});
          received = true;
          return {
            Messages: [
              { MessageId: 'm1', ReceiptHandle: 'r1', Body: JSON.stringify(good) },
              { MessageId: 'm2', ReceiptHandle: 'r2', Body: JSON.stringify(good) },
            ],
          };
        },
      };
      const finish: (() => void)[] = [];
      const dispatcher = {
        dispatch: () => new Promise<void>((r) => finish.push(r)),
      };
      const c = new SqsConsumer(
        client as never,
        'https://sqs.example/queue',
        dispatcher as unknown as Dispatcher,
        { error: () => {} } as unknown as PinoLogger,
      );
      const start = Date.now();
      c.start();
      // The first message takes 50 s; the second waits behind it.
      await vi.advanceTimersByTimeAsync(50_000);
      const r2 = visibility.filter((v) => v.handle === 'r2');
      expect(r2.length).toBeGreaterThan(0);
      expect(r2[0]!.at - start).toBeLessThan(QUEUE_VISIBILITY_TIMEOUT_SECONDS * 1000);
      expect(r2.every((v) => v.seconds === QUEUE_VISIBILITY_TIMEOUT_SECONDS)).toBe(true);
      finish[0]!();
      await vi.advanceTimersByTimeAsync(1);
      finish[1]!();
      await vi.advanceTimersByTimeAsync(1);
      // Both done: nothing is renewed after.
      const before = visibility.length;
      await vi.advanceTimersByTimeAsync(HEARTBEAT_SECONDS * 3 * 1000);
      expect(visibility).toHaveLength(before);
    } finally {
      vi.useRealTimers();
    }
  });

  /** A consumer over one batch whose handlers wait until the test finishes them. */
  function batchRig(ids: string[]) {
    const visibility: { handle: unknown; seconds: unknown }[] = [];
    const finish: (() => void)[] = [];
    const dispatched: string[] = [];
    let block: ((handle: unknown, seconds: unknown) => Promise<void> | undefined) | undefined;
    const client = {
      send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
        if (cmd.constructor.name === 'ChangeMessageVisibilityCommand') {
          const { ReceiptHandle, VisibilityTimeout } = cmd.input;
          await block?.(ReceiptHandle, VisibilityTimeout);
          visibility.push({ handle: ReceiptHandle, seconds: VisibilityTimeout });
        }
        return {};
      },
    };
    const dispatcher = {
      dispatch: (e: { id: string }) => {
        dispatched.push(e.id);
        return new Promise<void>((r) => finish.push(r));
      },
    };
    const c = new SqsConsumer(
      client as never,
      'https://sqs.example/queue',
      dispatcher as unknown as Dispatcher,
      { error: () => {} } as unknown as PinoLogger,
    );
    const messages = ids.map((id) => ({
      MessageId: id,
      ReceiptHandle: `r-${id}`,
      Body: JSON.stringify({ ...good, id }),
    }));
    const last = (handle: string) => visibility.filter((v) => v.handle === handle).at(-1)?.seconds;
    return {
      c,
      messages,
      visibility,
      finish,
      dispatched,
      last,
      setBlock: (b: typeof block) => (block = b),
    };
  }
  const ids = [
    '01939a5e-0000-7000-8000-0000000000a1',
    '01939a5e-0000-7000-8000-0000000000a2',
    '01939a5e-0000-7000-8000-0000000000a3',
  ];

  // C007 review: a hung handler must not keep the rest of its batch hidden for good.
  it('puts messages still waiting back on the queue after the batch hold, and skips them', async () => {
    vi.useFakeTimers();
    try {
      const rig = batchRig(ids.slice(0, 2));
      (rig.c as unknown as { running: boolean }).running = true;
      const done = rig.c.runBatch(rig.messages as Message[]);
      await vi.advanceTimersByTimeAsync((BATCH_HOLD_SECONDS + HEARTBEAT_SECONDS) * 1000);
      expect(rig.last('r-' + ids[1])).toBe(0);
      const after = rig.visibility.length;
      await vi.advanceTimersByTimeAsync(HEARTBEAT_SECONDS * 2 * 1000);
      // Only the message being handled is still kept hidden.
      expect(rig.visibility.slice(after).every((v) => v.handle === 'r-' + ids[0])).toBe(true);
      expect(rig.last('r-' + ids[0])).toBe(QUEUE_VISIBILITY_TIMEOUT_SECONDS);
      rig.finish[0]!();
      await done;
      expect(rig.dispatched).toEqual([ids[0]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never hides a message again after releasing it, even with a renewal under way', async () => {
    vi.useFakeTimers();
    try {
      const rig = batchRig(ids);
      (rig.c as unknown as { running: boolean }).running = true;
      const done = rig.c.runBatch(rig.messages as Message[]);
      // The first renewal stalls on the message being handled.
      let unblock!: () => void;
      rig.setBlock((handle, seconds) =>
        handle === 'r-' + ids[0] && seconds === QUEUE_VISIBILITY_TIMEOUT_SECONDS
          ? new Promise<void>((r) => (unblock = r))
          : undefined,
      );
      await vi.advanceTimersByTimeAsync(HEARTBEAT_SECONDS * 1000);
      expect(unblock).toBeDefined();
      rig.setBlock(undefined);
      // Told to stop while that renewal hangs; the handler then finishes.
      (rig.c as unknown as { running: boolean }).running = false;
      rig.finish[0]!();
      await vi.advanceTimersByTimeAsync(1);
      unblock();
      await done;
      // Whatever the stalled renewal still had to send has been sent by now.
      await vi.advanceTimersByTimeAsync(1);
      expect(rig.last('r-' + ids[1])).toBe(0);
      expect(rig.last('r-' + ids[2])).toBe(0);
      expect(rig.dispatched).toEqual([ids[0]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps renewing the message being handled, and finishes, when a call for a waiting one hangs', async () => {
    vi.useFakeTimers();
    try {
      const rig = batchRig(ids);
      (rig.c as unknown as { running: boolean }).running = true;
      const done = rig.c.runBatch(rig.messages as Message[]);
      let finished = false;
      void done.then(() => (finished = true));
      // Every renewal of the second message hangs and never answers.
      rig.setBlock((handle, seconds) =>
        handle === 'r-' + ids[1] && seconds === QUEUE_VISIBILITY_TIMEOUT_SECONDS
          ? new Promise<void>(() => {})
          : undefined,
      );
      await vi.advanceTimersByTimeAsync(HEARTBEAT_SECONDS * 4 * 1000);
      const renewals = rig.visibility.filter((v) => v.handle === 'r-' + ids[0]).length;
      expect(renewals).toBeGreaterThanOrEqual(4);
      // Told to stop; the handler finishes. No hung call holds up the end.
      (rig.c as unknown as { running: boolean }).running = false;
      rig.finish[0]!();
      await vi.advanceTimersByTimeAsync(VISIBILITY_CALL_TIMEOUT_MS);
      expect(finished).toBe(true);
      expect(rig.last('r-' + ids[1])).toBe(0);
      expect(rig.last('r-' + ids[2])).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('on stop, puts received messages it has not started back on the queue', async () => {
    const sent: { name: string; input: Record<string, unknown> }[] = [];
    let received = false;
    const dispatched: unknown[] = [];
    // eslint-disable-next-line prefer-const -- the dispatcher stub needs it first
    let c: SqsConsumer;
    const client = {
      send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
        sent.push({ name: cmd.constructor.name, input: cmd.input });
        if (cmd.constructor.name !== 'ReceiveMessageCommand') return {};
        if (received) return { Messages: [] };
        received = true;
        return {
          Messages: [
            { MessageId: 'm1', ReceiptHandle: 'r1', Body: JSON.stringify(good) },
            { MessageId: 'm2', ReceiptHandle: 'r2', Body: JSON.stringify(good) },
          ],
        };
      },
    };
    let stopping!: Promise<void>;
    const dispatcher = {
      dispatch: async (e: unknown) => {
        dispatched.push(e);
        // The task is told to stop while it handles the first message.
        stopping = c.stop();
      },
    };
    c = new SqsConsumer(
      client as never,
      'https://sqs.example/queue',
      dispatcher as unknown as Dispatcher,
      { error: () => {} } as unknown as PinoLogger,
    );
    c.start();
    await vi.waitFor(() => expect(stopping).toBeDefined());
    await stopping;
    expect(dispatched).toHaveLength(1);
    expect(sent.filter((s) => s.name === 'ChangeMessageVisibilityCommand')).toEqual([
      expect.objectContaining({
        input: expect.objectContaining({ ReceiptHandle: 'r2', VisibilityTimeout: 0 }),
      }),
    ]);
  });
});

describe('outbox relay backoff (B019)', () => {
  it('doubles per failure, with jitter, up to ten minutes', () => {
    expect(backoffSeconds(1, () => 0)).toBe(2);
    expect(backoffSeconds(5, () => 0)).toBe(32);
    expect(backoffSeconds(30, () => 0)).toBe(MAX_BACKOFF_SECONDS);
    expect(backoffSeconds(30, () => 1)).toBe(MAX_BACKOFF_SECONDS * 1.2);
  });
});
