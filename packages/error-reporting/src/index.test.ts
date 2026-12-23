import type { ErrorEvent } from '@sentry/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isExpected,
  isOurs,
  limiter,
  reportingOrigin,
  safeEvent,
  safeFile,
  safeMessage,
} from './index.js';
import { createErrorReporter } from './server.js';

const DSN = 'https://abc123@o1.ingest.de.sentry.io/42';

describe('the DSN', () => {
  it('gives its own host and nothing wider', () => {
    expect(reportingOrigin(DSN)).toBe('https://o1.ingest.de.sentry.io');
    expect(reportingOrigin(' http://key@localhost:9999/1 ')).toBe('http://localhost:9999');
  });

  it.each([
    undefined,
    '',
    ' ',
    'off',
    'http://key@sentry.example/1',
    'https://sentry.example/1',
    'https://key:secret@sentry.example/1',
    'https://key@*.sentry.io/1',
    'https://key@sentry.example;script-src/1',
    'https://key@sentry.example/1?x=1',
  ])('is off for %s', (dsn) => {
    expect(reportingOrigin(dsn)).toBeUndefined();
    expect(createErrorReporter({ dsn, environment: 'dev' })).toBeUndefined();
  });
});

describe('messages', () => {
  it.each([
    "Cannot read properties of undefined (reading 'title')",
    'e.map is not a function',
    "undefined is not an object (evaluating 'e.event.title')",
    'Could not load the manage page (HTTP 503)',
    'fetch failed',
  ])('sends one written by the browser, Node or us: %s', (message) => {
    expect(safeMessage(message)).toBe(message);
  });

  it.each([
    'Priya Nair <priya@outpost.example>',
    `"Priya's garden, 1203 9 Ave SE" is not valid JSON`,
    'Failed to parse URL from /venue/answer/k7Qx?t=1',
    'No such payment_method: pm_1Abc; card ending 4242',
    "Could not load Vern's Hall (HTTP 503)",
    "Cannot read properties of undefined (reading 'title') for priya@outpost.example",
  ])('leaves out anything else: %s', (message) => {
    expect(safeMessage(message)).toBe('(message left out)');
  });

  it("cuts React's link, which repeats the values", () => {
    expect(
      safeMessage('Minified React error #418; visit https://react.dev/errors/418?args[]=Priya'),
    ).toBe('Minified React error #418');
  });
});

describe('file names', () => {
  it('keeps paths inside the build only', () => {
    expect(safeFile('https://outpost.example/_next/static/chunks/0a1.js?dpl=9')).toBe(
      '/_next/static/chunks/0a1.js',
    );
    expect(safeFile('C:\\Users\\someone\\web\\.next\\server\\chunks\\ssr\\1.js')).toBe(
      '/.next/server/chunks/ssr/1.js',
    );
    expect(safeFile('file:///app/dist/events/events.service.js')).toBe(
      '/dist/events/events.service.js',
    );
  });

  it('never keeps the address of a page', () => {
    expect(safeFile('https://outpost.example/venue/answer/k7Qx')).toBeUndefined();
    expect(safeFile('https://outpost.example/e/board-games?invite=k7Qx')).toBeUndefined();
    expect(safeFile('https://js.stripe.com/v3/')).toBeUndefined();
  });
});

describe('expected errors', () => {
  const error = (fields: object, message = 'x') => Object.assign(new Error(message), fields);

  it.each([
    ['not found', error({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })],
    ['a redirect', error({ digest: 'NEXT_REDIRECT;replace;/;307;' })],
    ['sign-in needed', error({ status: 401 })],
    ['a rate limit', error({}, 'Could not load your people (HTTP 429)')],
    ['validation', error({ name: 'ZodError' })],
    ['a request the person left', error({ name: 'AbortError' })],
    ['a thrown value that is not an error', { email: 'priya@outpost.example' }],
  ])('skips %s', (_, value) => expect(isExpected(value)).toBe(true));

  it('keeps faults of ours', () => {
    expect(isExpected(new TypeError('x'))).toBe(false);
    expect(isExpected(error({ status: 503 }))).toBe(false);
    expect(isExpected(error({}, 'Could not load your people (HTTP 500)'))).toBe(false);
  });
});

it('caps how many are sent in a window', () => {
  let now = 0;
  const allowed = limiter(2, 60, () => now);
  expect([allowed(), allowed(), allowed()]).toEqual([true, true, false]);
  now = 60;
  expect(allowed()).toBe(true);
});

it('knows an error with none of our code in its stack', () => {
  const event = {
    exception: {
      values: [
        { type: 'Error', stacktrace: { frames: [{ filename: 'https://js.stripe.com/v3/' }] } },
      ],
    },
  } as ErrorEvent;
  expect(isOurs(safeEvent(event, { originalException: new Error('x') })!)).toBe(false);
});

describe('what a server sends', () => {
  const sent: { url: string; init: RequestInit }[] = [];
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response(null, { status: 200 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /** An error with everything a report must not carry. */
  const loaded = () => {
    const error = new Error('Priya Nair, priya@outpost.example, 1203 9 Ave SE, card 4242', {
      cause: Object.assign(new Error('cause for Priya'), { code: 'ECONNREFUSED' }),
    });
    error.stack = [
      `Error: ${error.message}`,
      '    at loadEvent (/var/task/apps/web/.next/server/chunks/ssr/ab1.js:1:234)',
      '    at eval (https://outpost.example/venue/answer/SECRETLINK:1:1)',
    ].join('\n');
    return Object.assign(error, {
      status: 500,
      userId: '7f0c1f0e-user',
      digest: '123456',
      headers: { cookie: 'op_id=COOKIE', authorization: 'Bearer TOKEN' },
      body: { note: 'BODY' },
      config: { url: 'https://api.example/v1/me?email=QUERY' },
    });
  };

  it('is these parts and nothing else', async () => {
    const reporter = createErrorReporter({ dsn: DSN, environment: 'dev' })!;
    reporter.report(loaded(), {
      route: '/e/[slug]',
      routeType: 'render',
      userId: '7f0c1f0e-user',
      path: '/e/priyas-garden?invite=INVITE',
    });
    await reporter.flush();

    expect(sent).toHaveLength(1);
    const { url, init } = sent[0]!;
    expect(new URL(url).host).toBe('o1.ingest.de.sentry.io');
    const [header, item, payload, ...rest] = String(init.body)
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(rest).toEqual([]);
    expect(Object.keys(header!).sort()).toEqual(['event_id', 'sent_at']);
    expect(item).toMatchObject({ type: 'event' });
    const { event_id, timestamp, ...event } = payload!;
    expect(typeof event_id).toBe('string');
    expect(typeof timestamp).toBe('number');
    expect(event).toEqual({
      platform: 'node',
      level: 'error',
      environment: 'dev',
      sdk: { name: 'outpost.error-reporting', settings: { infer_ip: 'never' } },
      tags: {
        route: '/e/[slug]',
        routeType: 'render',
        digest: '123456',
        code: 'ECONNREFUSED',
        status: '500',
      },
      exception: {
        values: [
          {
            type: 'Error',
            value: '(message left out)',
            mechanism: { type: 'generic', handled: true },
            stacktrace: {
              frames: [
                { filename: '[other]', in_app: false },
                {
                  filename: '/.next/server/chunks/ssr/ab1.js',
                  function: 'loadEvent',
                  lineno: 1,
                  colno: 234,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
    });
    expect(String(init.body)).not.toMatch(
      /priya|4242|Ave|SECRETLINK|COOKIE|TOKEN|BODY|QUERY|INVITE|7f0c1f0e/i,
    );
  });

  it('includes an error with no stack, as a failed fetch in a page has', async () => {
    const reporter = createErrorReporter({ dsn: DSN, environment: 'dev' })!;
    const error = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    error.stack = undefined;
    reporter.report(error, { route: '/explore' });
    await reporter.flush();
    expect(String(sent[0]?.init.body)).toContain('"route":"/explore","code":"ECONNREFUSED"');
  });

  it('is nothing for an expected error, and at most 30 a minute', async () => {
    const reporter = createErrorReporter({ dsn: DSN, environment: undefined })!;
    reporter.report(Object.assign(new Error('x'), { status: 404 }));
    await reporter.flush();
    expect(sent).toHaveLength(0);
    for (let i = 0; i < 40; i++) reporter.report(loaded());
    await reporter.flush();
    expect(sent).toHaveLength(30);
  });

  it('does not throw when Sentry is unreachable', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    const reporter = createErrorReporter({ dsn: DSN, environment: 'dev' })!;
    reporter.report(loaded());
    await expect(reporter.flush()).resolves.toBeUndefined();
  });
});
