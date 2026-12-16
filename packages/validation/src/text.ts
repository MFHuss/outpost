import { z } from 'zod';

/**
 * Control characters (C0, DEL, C1) and the Unicode line and paragraph
 * separators. A one-line field such as an event title or a display name ends up
 * in calendar files, email subjects and push banners, where a stray carriage
 * return or escape code can break the line or forge a header (security review
 * 2026-12, API-12). They become a space; runs of spaces then collapse.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/**
 * Invisible characters that reverse or isolate the reading direction: the
 * embeddings and overrides U+202A to U+202E and the isolates U+2066 to U+2069.
 * Typed into a title, a note or a name they can make a link, an amount or a name
 * read as another one, so every free-text field drops them on input.
 *
 * Deliberately kept: U+200D and U+200C (joiners, which emoji sequences and Persian
 * and Indic scripts need) and U+200E, U+200F and U+061C (direction marks, which
 * Arabic, Hebrew and Persian text uses legitimately and which only nudge a
 * neighbouring character, not whole spans).
 */
const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/g;

/** Removes the bidirectional override, embedding and isolate characters. */
export function stripBidi(value: string): string {
  return value.replace(BIDI_CONTROLS, '');
}

/**
 * A zod string for free text: use `text()` instead of `z.string()` so the
 * controls go before `trim`, length limits and `containsLink` see the value
 * (text that was only such characters counts as empty).
 */
export const text = () => z.string().overwrite(stripBidi);

export function singleLine(value: string): string {
  return stripBidi(value).replace(CONTROL, ' ').replace(/ {2,}/g, ' ');
}

/** Zero-width space, word joiner, byte order mark, soft hyphen. */
const INVISIBLE = /[\u200b\u2060\ufeff\u00ad]/g;

/** A name ending in a common top-level domain, with no scheme or path. */
const BARE_DOMAIN =
  /\b[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|ca|io|co|app|dev|info|biz|me|xyz|link|online|site|shop|store|page|club|live|top|ly|gl|us|uk)\b/i;

/**
 * Whether text looks like it holds a link: a scheme (`https:`, `mailto:`), a
 * `www.` name, `word.tld/...`, or a bare domain with a common ending
 * (`verify-outpost.com`), which mail apps turn into a link. Venue requests carry
 * no links (ADR 0049), so a note with one is refused and a title with one is
 * shown as "an event".
 */
export function containsLink(raw: string): boolean {
  // Strip first, so `exam\u202eple.com` is read as the domain it displays.
  // Characters that show nothing are dropped for this check only (not from the
  // saved text), so `outpost.<ZWSP>com` still counts. Joiners (U+200C, U+200D) are
  // left alone: they sit inside emoji and Persian words and split no domain.
  const value = stripBidi(raw).replace(INVISIBLE, '');
  return (
    /\b[a-z][a-z0-9+.-]*:\/\//i.test(value) ||
    /\b(mailto|tel|sms|javascript|data):/i.test(value) ||
    /\bwww\./i.test(value) ||
    /\b[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\//i.test(value) ||
    BARE_DOMAIN.test(value)
  );
}
