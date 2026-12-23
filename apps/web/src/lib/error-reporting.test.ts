// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DSN = 'https://abc123@o1.ingest.de.sentry.io/42';
const sent: { url: string; init: RequestInit }[] = [];
const loaded = vi.fn();

/** A failure as Safari writes it, on a page whose address is a secret link. */
function failure(message: string, name = 'TypeError') {
  const error = new Error(message);
  error.name = name;
  error.stack = [
    'render@https://outpost.example/_next/static/chunks/0a1b.js?dpl=1:1:2345',
    'global code@https://outpost.example/venue/answer/SECRETLINK?email=priya@outpost.example:12:3',
  ].join('\n');
  return error;
}
/** The page's own listener, called directly: Vitest fails a run on a real uncaught error. */
let onError: (event: Pick<ErrorEvent, 'error'>) => void = () => undefined;
const uncaught = (error: unknown) => onError({ error });
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

async function start(dsn?: string) {
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', dsn);
  vi.stubEnv('NEXT_PUBLIC_SENTRY_ENVIRONMENT', 'dev');
  vi.resetModules();
  vi.doMock('./error-reporting-sdk', async (original) => {
    loaded();
    return original();
  });
  const reporting = await import('./error-reporting');
  reporting.startErrorReporting();
  return reporting;
}

beforeEach(() => {
  sent.length = 0;
  loaded.mockClear();
  onError = () => undefined;
  vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, listener: never) => {
    if (type === 'error') onError = listener;
  }) as never);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(null, { status: 200 });
  });
  document.cookie = 'op_id=COOKIE';
  window.history.pushState(null, '', '/venue/answer/SECRETLINK?email=priya@outpost.example');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('browser error reports', () => {
  it('are off without a DSN: the SDK is not loaded and nothing is sent', async () => {
    const { reportError } = await start();
    uncaught(failure('e.map is not a function'));
    reportError(failure('e.map is not a function'));
    await settle();
    expect(loaded).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('hold the kind of error and our own frames, and nothing about the person', async () => {
    await start(DSN);
    // Before the SDK has arrived.
    uncaught(failure("undefined is not an object (evaluating 'e.event.title')"));
    await vi.waitFor(() => expect(sent).toHaveLength(1), 5000);
    const { url, init } = sent[0]!;
    expect(new URL(url).host).toBe('o1.ingest.de.sentry.io');
    expect(init).toMatchObject({ referrerPolicy: 'no-referrer', credentials: 'omit' });
    const [header, , payload, ...rest] = String(init.body)
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(rest).toEqual([]);
    expect(Object.keys(header!).sort()).toEqual(['event_id', 'sdk', 'sent_at']);
    expect(header!.sdk).toEqual({ name: 'sentry.javascript.browser', version: expect.any(String) });
    const { event_id, timestamp, ...event } = payload!;
    expect([typeof event_id, typeof timestamp]).toEqual(['string', 'number']);
    expect(event).toEqual({
      platform: 'javascript',
      level: 'error',
      environment: 'dev',
      sdk: {
        name: 'outpost.error-reporting',
        version: expect.any(String),
        settings: { infer_ip: 'never' },
        integrations: [],
        packages: [{ name: 'npm:@sentry/browser', version: expect.any(String) }],
      },
      tags: {},
      exception: {
        values: [
          {
            type: 'TypeError',
            value: "undefined is not an object (evaluating 'e.event.title')",
            mechanism: { type: 'generic', handled: false },
            stacktrace: {
              frames: [
                { filename: '[other]', in_app: false },
                {
                  filename: '/_next/static/chunks/0a1b.js',
                  function: 'render',
                  lineno: 1,
                  colno: 2345,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
    });
    expect(String(init.body)).not.toMatch(/SECRETLINK|priya|COOKIE|outpost\.example/i);
  });

  it('are not sent for what the server reported, an expected error or a value that is no error', async () => {
    const { reportError } = await start(DSN);
    await vi.waitFor(() => expect(loaded).toHaveBeenCalled());
    reportError(Object.assign(failure('x', 'Error'), { digest: '123' }));
    reportError(failure('x', 'AbortError'));
    uncaught({ email: 'priya@outpost.example' });
    uncaught(null);
    const extension = failure('Failed to fetch');
    extension.stack = 'run@safari-web-extension://1/content.js:1:2';
    uncaught(extension);
    await settle();
    expect(sent).toEqual([]);
  });

  it('stop after 10 on one page', async () => {
    const { reportError } = await start(DSN);
    await vi.waitFor(() => expect(loaded).toHaveBeenCalled());
    await settle();
    for (let i = 0; i < 15; i++) reportError(failure('Failed to fetch'));
    await vi.waitFor(() => expect(sent).toHaveLength(10));
    await settle();
    expect(sent).toHaveLength(10);
  });
});
