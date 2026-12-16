// Where a caught render failure is reported. The app has no crash-reporting service yet
// (nothing is wired in), so this is logError (console.error), which a release build still sends to the
// device log. One place, so a reporting service is a one-line change later.
import { logError } from './log';

/**
 * Reports a failure without its message or stack: a card field that fails to load could in
 * principle carry a card number or a name in its text, so only a fixed label and the error's
 * class name are written.
 */
export function reportRenderError(where: string, error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  logError(`${where} failed to render (${name})`);
}
