import type { ErrorEvent, EventHint, StackFrame } from '@sentry/core';

/**
 * What an error report may hold (ADR 0064). One rule for the browser, the web server, the
 * API and the worker: the report is built again from a short list of parts that come from
 * our own code, and everything else the SDK collected is left behind. A new field in a
 * later SDK version is therefore left out too, until someone adds it here.
 */

/** Where reports go: the DSN's own origin, for the content security policy. Undefined: off. */
export function reportingOrigin(dsn: string | undefined): string | undefined {
  const value = dsn?.trim();
  if (!value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  const local = url.protocol === 'http:' && url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !local) return undefined;
  // One plain host, a public key, a project number. No password (old "secret" DSNs).
  if (!/^[a-z0-9.-]+$/i.test(url.hostname) || !/^\w+$/.test(url.username)) return undefined;
  if (url.password || !/^\/\d+$/.test(url.pathname) || url.search || url.hash) return undefined;
  return url.origin;
}

const MESSAGE_LEFT_OUT = '(message left out)';

/**
 * Error messages can quote anything: a name, an address, a link with a token. So a message is
 * sent only when it has one of these shapes, which the browser, Node, React or our own code
 * writes and which hold nothing but code names and numbers.
 */
const ID = String.raw`[\w$]{1,60}`;
const PATH = String.raw`[\w$.()[\]]{1,120}`;
const SAFE_MESSAGES = [
  String.raw`Cannot (?:read|set) properties of (?:undefined|null) \((?:reading|setting) '${ID}'\)`,
  String.raw`(?:\(intermediate value\))?${PATH} is (?:not (?:a function|iterable|defined|a constructor)|undefined|null)`,
  String.raw`(?:undefined|null) is not (?:an object|a function) \(evaluating '${PATH}'\)`,
  String.raw`Can't find variable: ${ID}`,
  String.raw`can't access property "${ID}", ${PATH} is (?:undefined|null)`,
  String.raw`Minified React error #\d+`,
  String.raw`Could not load [a-z ]{1,40}(?: \(HTTP \d{3}\))?`,
  String.raw`GET /v1/me failed with \d{3}`,
  'Maximum call stack size exceeded',
  'Failed to fetch',
  'Load failed',
  'fetch failed',
  'NetworkError when attempting to fetch resource\\.',
  'Invalid time value',
  'Invalid array length',
].map((shape) => new RegExp(`^${shape}$`));

export function safeMessage(message: string | undefined): string {
  if (!message) return '';
  // React's production errors go on with a link that repeats the values.
  const text = /^Minified React error #\d+/.exec(message)?.[0] ?? message;
  return SAFE_MESSAGES.some((shape) => shape.test(text)) ? text : MESSAGE_LEFT_OUT;
}

/**
 * A stack frame's file as a path inside our build, or undefined. Never the page's address:
 * browsers use that as the file name of inline scripts, and it can hold a secret link.
 */
export function safeFile(filename: string | undefined): string | undefined {
  if (!filename) return undefined;
  const path = filename.replaceAll('\\', '/').split(/[?#]/, 1)[0]!;
  if (/^node:[\w/.-]+$/.test(path)) return path;
  const start = Math.max(
    ...['/_next/static/', '/.next/', '/node_modules/', '/dist/'].map((part) =>
      path.lastIndexOf(part),
    ),
  );
  const file = start < 0 ? '' : path.slice(start);
  return /^\/[\w./@+~()[\]-]+\.[cm]?js$/.test(file) ? file : undefined;
}

type Loose = Record<string, unknown>;
const asObject = (value: unknown): Loose =>
  value !== null && typeof value === 'object' ? (value as Loose) : {};

/** The HTTP status an error carries, as a field or at the end of one of our own messages. */
function statusOf(error: Loose): number | undefined {
  const field = error.status ?? error.statusCode;
  if (typeof field === 'number') return field;
  const inText = /^(?:Could not load|GET \/v1\/me).* (\d{3})\)?$/.exec(String(error.message ?? ''));
  return inText ? Number(inText[1]) : undefined;
}

/**
 * Not a fault of ours, so never sent: a missing page, a refused sign-in or rate limit (any 4xx),
 * input that failed validation, Next.js's own redirect and not-found signals, a request
 * the person left. Anything that is not an Error is skipped too: it has no stack to act on.
 */
export function isExpected(error: unknown): boolean {
  if (!(error instanceof Error)) return true;
  const e = error as unknown as Loose;
  if (['AbortError', 'ResponseAborted', 'ZodError', '$ZodError'].includes(error.name)) return true;
  if (typeof e.digest === 'string' && /^(?:NEXT_|DYNAMIC_|BAILOUT_)/.test(e.digest)) return true;
  const status = statusOf(e);
  return status !== undefined && status >= 400 && status < 500;
}

/** Names of tags that may be sent, and the only shapes their values may have. */
const TAGS: Record<string, RegExp> = {
  /** The route's pattern (`/e/[slug]`), never the address with its values. */
  route: /^\/[\w\-./()[\]]*$/,
  routeType: /^[a-z]{1,20}$/,
  /** Next.js's hash of the error, which the server log line has too. */
  digest: /^\d{1,20}$/,
  /** Node and Prisma codes: ECONNREFUSED, P2002. */
  code: /^[A-Z][A-Z0-9_]{1,40}$/,
  status: /^5\d{2}$/,
};

function tagsFrom(event: ErrorEvent, error: Loose): Record<string, string> {
  const all: Loose = {
    ...event.tags,
    digest: error.digest,
    code: error.code ?? asObject(error.cause).code,
    status: statusOf(error),
  };
  return Object.fromEntries(
    Object.entries(TAGS).flatMap(([name, shape]) => {
      const value = String(all[name] ?? '');
      return shape.test(value) ? [[name, value]] : [];
    }),
  );
}

function safeFrame(frame: StackFrame): StackFrame {
  const filename = safeFile(frame.filename);
  // A frame that isn't ours keeps its place in the stack and nothing else.
  if (!filename) return { filename: '[other]', in_app: false };
  const name = frame.function;
  return {
    filename,
    ...(name && /^[\w$.<> ]{1,100}$/.test(name) ? { function: name } : {}),
    ...(frame.lineno === undefined ? {} : { lineno: frame.lineno }),
    ...(frame.colno === undefined ? {} : { colno: frame.colno }),
    in_app: !/^node:|\/node_modules\//.test(filename),
  };
}

/** `beforeSend`: the event to send, built from the allowed parts, or null to send nothing. */
export function safeEvent(event: ErrorEvent, hint: EventHint): ErrorEvent | null {
  const error = hint.originalException;
  if (isExpected(error)) return null;
  const values = (event.exception?.values ?? []).map((value) => ({
    type: /^[\w$.]{1,60}$/.test(value.type ?? '') ? value.type : 'Error',
    value: safeMessage(value.value),
    stacktrace: { frames: (value.stacktrace?.frames ?? []).map(safeFrame) },
    mechanism: { type: 'generic', handled: value.mechanism?.handled ?? true },
  }));
  // Ties a file to its uploaded source map: a random id per build file.
  const images = (event.debug_meta?.images ?? []).flatMap((image) => {
    if (image.type !== 'sourcemap' || !/^[0-9a-f-]{32,36}$/i.test(image.debug_id)) return [];
    const code_file = safeFile(image.code_file);
    return code_file ? [{ type: image.type, code_file, debug_id: image.debug_id }] : [];
  });
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    exception: { values },
    tags: tagsFrom(event, asObject(error)),
    // Tells Sentry not to add the address the report came from.
    sdk: { name: 'outpost.error-reporting', settings: { infer_ip: 'never' } },
    ...(images.length ? { debug_meta: { images } } : {}),
  };
}

/** Whether any of our own code is in the stack: not a browser extension's or Stripe's error. */
export function isOurs(event: ErrorEvent): boolean {
  return !!event.exception?.values?.some((v) =>
    v.stacktrace?.frames?.some((f) => f.filename !== '[other]'),
  );
}

/** True for the first `max` calls in each window, so a loop or an outage can't use up the plan. */
export function limiter(max: number, windowMs = Infinity, now: () => number = Date.now) {
  let started = now();
  let used = 0;
  return () => {
    if (now() - started >= windowMs) {
      started = now();
      used = 0;
    }
    return ++used <= max;
  };
}

/** Settings every client uses: nothing collected beyond the error itself. */
export const QUIET_OPTIONS = {
  integrations: [],
  sendClientReports: false,
  maxBreadcrumbs: 0,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
  },
};
