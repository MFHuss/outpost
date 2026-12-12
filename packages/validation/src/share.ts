/**
 * Share links (screen 4.11; ADR 0047, links only). Outpost sends nothing: these
 * open the person's own app with the text filled in. The URL is the event's or
 * community's public page, with no tracking parameters and nothing personal.
 */

/** `wa.me/?text=` opens WhatsApp's chat picker with the text filled in (click to chat FAQ). */
export function whatsAppShareUrl(text: string, url: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
}

/** Telegram's share link (`core.telegram.org/api/links`): both parts URL-encoded. */
export function telegramShareUrl(text: string, url: string): string {
  return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
}

/** Keeps a "Share this week" message comfortably short for a group chat. */
export const SHARE_WEEK_MAX = 1000;

/**
 * "Share this week" for community hosts (spec section 5): a heading line, then up
 * to three events, one line each with its link. Events are dropped from the end
 * until the text fits in `SHARE_WEEK_MAX` characters. Returns null with no events.
 */
export function shareWeekText(heading: string, lines: string[]): string | null {
  const picked = lines.slice(0, 3);
  while (picked.length) {
    const text = [heading, ...picked].join('\n');
    if (text.length <= SHARE_WEEK_MAX) return text;
    picked.pop();
  }
  return null;
}
