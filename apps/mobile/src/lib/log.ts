// The app's only way to write to the device log (mobile review MOB-11, ticket SOC-APP-22).
// React Native release builds still send console output to logcat and the iOS unified
// log, so outside __DEV__ a line carries a fixed message and a short error code only,
// never the error object, its message or its stack (which could hold a token, an
// email or a response body). In development the full error is logged as before.
// ESLint refuses bare `console` everywhere else in src.

export type LogSink = (line: string, detail?: unknown) => void;

/** A short code that says what kind of failure it was without saying what it held. */
export function errorLabel(error: unknown): string {
  if (error === undefined) return 'none';
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && /^[\w.-]{1,40}$/.test(code)) return code;
    if (error instanceof Error && /^\w{1,40}$/.test(error.name)) return error.name;
    return 'object';
  }
  return typeof error;
}

/** What a release build writes for `message` and `error`. */
export function releaseLine(message: string, error?: unknown): string {
  return error === undefined ? message : `${message} (${errorLabel(error)})`;
}

export function createLogger(isDev: boolean, sink: LogSink) {
  return (message: string, error?: unknown) => {
    if (isDev) sink(message, error);
    else sink(releaseLine(message, error));
  };
}

// The one place console is allowed (eslint.config.js leaves this file out of the ban).
const sink =
  (write: (...args: unknown[]) => void): LogSink =>
  (line, detail) =>
    detail === undefined ? write(line) : write(line, detail);
const warnSink = sink((...args) => console.warn(...args));
const errorSink = sink((...args) => console.error(...args));

const isDev = typeof __DEV__ !== 'undefined' && __DEV__;

/**
 * Logs a warning. `message` must be a fixed string: put anything variable in `error`,
 * which a release build reduces to its code.
 */
export const logWarning = createLogger(isDev, warnSink);
/** As `logWarning`, at error level (render failures). */
export const logError = createLogger(isDev, errorSink);
