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

/**
 * Characters that take no room or show as blank: soft hyphen, direction marks,
 * zero-width spaces and joiners, invisible operators, variation selectors, the
 * Hangul fillers and the empty Braille cell.
 */
const BLANK =
  /[\s\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\u2800\u3164\ufeff\uffa0]|[\ufe00-\ufe0f]/g;

/** Whether text would show as nothing at all, so a field with only this is empty. */
export function showsNothing(value: string): boolean {
  return value.replace(BLANK, '') === '';
}

/** Zero-width space, word joiner, byte order mark, soft hyphen. */
const INVISIBLE = /[\u200b\u2060\ufeff\u00ad]/g;

/*
 * Each pattern below looks only at the character before the dot (or the "://"),
 * never at the whole name: a leading `[a-z0-9-]+` is tried again from every
 * hyphen, so its time grew with the square of the text (40 KB took seconds).
 * Keep them that way; contains-link.test.ts times them.
 */

/**
 * A name ending in a common top-level domain, with no scheme or path. Endings that
 * are also everyday words or short forms ("in", "is", "to", "at", "id", "pm") are
 * left out: people forget the space after a full stop.
 */
const BARE_DOMAIN =
  /[a-z0-9-]\.(com|net|org|ca|io|co|app|dev|info|biz|me|xyz|link|online|site|shop|store|page|club|live|top|ly|gl|gle|gg|ru|cn|tk|eu|de|fr|nl|tv|cc|ai|us|uk)\b/i;

/**
 * A missing space after a full stop that can only be prose, never a name: a time
 * and the next sentence ("at 7.Live music"), and a numbered street with its
 * quadrant ("9 Ave.SE/Centre St"; .se and .ne are real endings, so the number and
 * the capitals are needed). Anything less certain stays refused: "snacks.Me" is
 * also a domain.
 */
const TIME_THEN_SENTENCE =
  /\b((?:[Aa]t|[Bb]y|[Ff]rom|[Uu]ntil|[Tt]ill|[Bb]efore|[Aa]fter|[Aa]round) (?:[01]?\d|2[0-3])(?::[0-5]\d)?\.)(?=[A-Z][a-z]+ [a-z])/g;
const STREET_THEN_QUADRANT =
  /\b(\d+(?:st|nd|rd|th)? (?:Ave|St|Rd|Dr|Blvd|Cres|Tr|Pl|Ct)\.)(?=(?:NE|SE)\/)/g;

/**
 * Whether text looks like it holds a link: a scheme (`https:`, `mailto:`), a
 * `www.` name, `word.tld/...`, or a bare domain with a common ending
 * (`verify-outpost.com`), which mail apps turn into a link. Venue requests carry
 * no links (ADR 0049), so a note with one is refused and a title with one is
 * shown as "an event". A phone number with its label ("Tel: 403-555-0100") is not
 * a link.
 */
export function containsLink(raw: string): boolean {
  // Strip first, so `exam\u202eple.com` is read as the domain it displays.
  // Characters that show nothing are dropped for this check only (not from the
  // saved text), so `outpost.<ZWSP>com` still counts. Joiners (U+200C, U+200D) are
  // left alone: they sit inside emoji and Persian words and split no domain.
  const value = stripBidi(raw)
    .replace(INVISIBLE, '')
    .replace(TIME_THEN_SENTENCE, '$1 ')
    .replace(STREET_THEN_QUADRANT, '$1 ');
  return (
    /[a-z0-9+.-]:\/\//i.test(value) ||
    /\b(mailto|javascript|data):/i.test(value) ||
    // As a label: before a space, a number or nothing.
    /\b(tel|sms):(?!\s|[+(]?\d|$)/i.test(value) ||
    /\bwww\./i.test(value) ||
    // "Ave.NW/Centre St": .nw and .sw are not domain endings.
    /[a-z0-9-]\.(?!(?:nw|sw)\/)[a-z]{2,}\//i.test(value) ||
    BARE_DOMAIN.test(value)
  );
}
