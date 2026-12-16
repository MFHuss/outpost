/**
 * Control characters (C0, DEL, C1) and the Unicode line and paragraph
 * separators. A one-line field such as an event title or a display name ends up
 * in calendar files, email subjects and push banners, where a stray carriage
 * return or escape code can break the line or forge a header (security review
 * 2026-12, API-12). They become a space; runs of spaces then collapse.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

export function singleLine(value: string): string {
  return value.replace(CONTROL, ' ').replace(/ {2,}/g, ' ');
}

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
export function containsLink(value: string): boolean {
  return (
    /\b[a-z][a-z0-9+.-]*:\/\//i.test(value) ||
    /\b(mailto|tel|sms|javascript|data):/i.test(value) ||
    /\bwww\./i.test(value) ||
    /\b[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\//i.test(value) ||
    BARE_DOMAIN.test(value)
  );
}
