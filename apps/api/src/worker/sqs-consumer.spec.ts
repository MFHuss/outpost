import type { Message } from '@aws-sdk/client-sqs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PinoLogger } from 'nestjs-pino';
import { parseEnvelope } from '../outbox/messages.js';
import { CLAIM_TIMEOUT_SECONDS, Dispatcher, HEARTBEAT_SECONDS } from './dispatcher.js';
import { backoffSeconds, MAX_BACKOFF_SECONDS } from './outbox-relay.js';
import { QUEUE_VISIBILITY_TIMEOUT_SECONDS, SqsConsumer } from './sqs-consumer.js';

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

  it('leaves a well-formed message of an unknown type on the queue, for a newer worker', async () => {
    const { c, sent, dispatched } = consumer();
    const body = JSON.stringify({ ...good, type: 'notifications.added_next_release' });
    expect(parseEnvelope(body)).toMatchObject({ ok: false, retry: true });
    await c.handle({ MessageId: 'm3', ReceiptHandle: 'r3', Body: body } as Message);
    expect(dispatched).toEqual([]);
    expect(sent).toHaveLength(0);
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
