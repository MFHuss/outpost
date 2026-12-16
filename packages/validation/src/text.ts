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

/**
 * A name ending in a common top-level domain, with no scheme or path. The ending
 * must stand alone (not "co" in "co-op"). Groups: the name before it, the ending.
 */
const BARE_DOMAIN =
  /\b([a-z0-9-]+(?:\.[a-z0-9-]+)*)\.(com|net|org|ca|io|co|app|dev|info|biz|me|xyz|link|online|site|shop|store|page|club|live|top|ly|gl|us|uk)(?![\w-])/gi;

/** Endings that are also plain English words, as in "snacks.Me later" (a missing space after a full stop). */
const WORD_ENDINGS = new Set([
  'me',
  'us',
  'top',
  'live',
  'page',
  'site',
  'club',
  'online',
  'link',
  'shop',
  'store',
  'info',
  'app',
]);

/**
 * A bare domain, except one word then a capitalised English word ("snacks.Me"),
 * which is a sentence run together. A lowercase or all-capitals ending, a name
 * with a hyphen, digit or second dot, and endings that are not words ("Ca", "Com")
 * all still count.
 */
function hasBareDomain(value: string): boolean {
  for (const m of value.matchAll(BARE_DOMAIN)) {
    const host = m[1]!;
    const ending = m[2]!;
    const sentenceRunOn =
      /^[A-Z][a-z]+$/.test(ending) &&
      WORD_ENDINGS.has(ending.toLowerCase()) &&
      /^[a-z]+$/i.test(host);
    if (!sentenceRunOn) return true;
  }
  return false;
}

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
    hasBareDomain(value)
  );
}
