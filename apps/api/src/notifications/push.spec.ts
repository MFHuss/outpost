import { ExpoPushSender } from './push.js';

// Security review WRK-12: push is best effort. A hung, failing or odd response
// must not throw, or the email after it is skipped and the whole message retried.
function sender(fetchImpl: typeof fetch, logs: string[] = []) {
  const prisma = {
    pushToken: {
      findMany: async () => [{ id: 't1', token: 'ExponentPushToken[abc12345]' }],
      deleteMany: async () => ({ count: 0 }),
    },
  };
  return new ExpoPushSender(prisma as never, undefined, (m) => logs.push(m), fetchImpl);
}

const message = { title: 'Trivia night', body: 'Starts at 7', path: '/e/trivia' };

describe('ExpoPushSender', () => {
  it('sets a deadline on the request', async () => {
    let signal: AbortSignal | undefined;
    const s = sender(async (_url, init) => {
      signal = init?.signal ?? undefined;
      return new Response(JSON.stringify({ data: [{ status: 'ok' }] }));
    });
    await s.send('u1', message);
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('logs and carries on when the request fails or times out', async () => {
    const logs: string[] = [];
    const s = sender(async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    }, logs);
    await expect(s.send('u1', message)).resolves.toBeUndefined();
    expect(logs[0]).toContain('Push send failed');
  });

  it('carries on when a 200 has an error body instead of tickets', async () => {
    const logs: string[] = [];
    const s = sender(
      async () => new Response(JSON.stringify({ errors: [{ code: 'PUSH_TOO_MANY' }] })),
      logs,
    );
    await expect(s.send('u1', message)).resolves.toBeUndefined();
    expect(logs).toEqual(['Push send returned no tickets']);
  });
});
