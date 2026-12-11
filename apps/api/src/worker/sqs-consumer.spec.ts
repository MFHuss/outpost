import type { Message } from '@aws-sdk/client-sqs';
import type { PinoLogger } from 'nestjs-pino';
import { parseEnvelope } from '../outbox/messages.js';
import type { Dispatcher } from './dispatcher.js';
import { SqsConsumer } from './sqs-consumer.js';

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
    const logger = { error: () => {} };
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

  it('dispatches a good message, then deletes it', async () => {
    const { c, sent, dispatched } = consumer();
    await c.handle({ MessageId: 'm2', ReceiptHandle: 'r2', Body: JSON.stringify(good) } as Message);
    expect(dispatched).toEqual([good]);
    expect(sent).toHaveLength(1);
  });
});
