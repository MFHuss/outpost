import { z } from 'zod';

/** The column size of `events.chat_link` and `communities.chat_link`. */
export const CHAT_LINK_MAX = 300;

/**
 * One kind of group chat link people can attach to an event or a community
 * (ADR 0047: links only; Outpost never joins, reads or posts into a group).
 */
export interface ChatLinkType {
  key: 'whatsapp' | 'discord' | 'telegram' | 'signal';
  /** A brand name, shown as is in every language. */
  label: string;
  /** Matched exactly against the URL's host name. No subdomains. */
  hosts: readonly string[];
  /** Matched against the path plus the fragment, e.g. `/AbC123` or `/#CjQK...`. */
  path: RegExp;
  /** Members see each other's phone numbers (the stronger notice, spec section 4). */
  showsPhoneNumbers: boolean;
}

/**
 * Telegram's own action paths on t.me. They look like usernames but open a Telegram
 * feature (proxy settings, sticker sets, sign-in, sharing) rather than a chat. Taken
 * from Telegram's deep link list (core.telegram.org/api/links) from memory, not
 * re-read for this change: **UNVERIFIED**. Paths with a second segment (`/s/...`,
 * `/c/...`, `/m/...`, `/share/url`) already fail the username rule, which allows no
 * slash, and `joinchat` passes only with a code after it.
 */
export const TELEGRAM_RESERVED = [
  'addemoji',
  'addlist',
  'addstickers',
  'addtheme',
  'bg',
  'boost',
  'confirmphone',
  'contact',
  'giftcode',
  'invoice',
  'iv',
  'joinchat',
  'login',
  'msg',
  'msg_url',
  'nft',
  'proxy',
  'setlanguage',
  'share',
  'socks',
] as const;

/**
 * The link type registry (messaging-platform-integrations.md, Architecture).
 * Adding a platform is one more entry. Invite code shapes are deliberately loose:
 * the vendors don't document their exact formats (UNVERIFIED), so the host name
 * is the check that matters and the path only has to look like an invite.
 */
export const CHAT_LINK_TYPES: readonly ChatLinkType[] = [
  {
    key: 'whatsapp',
    label: 'WhatsApp',
    hosts: ['chat.whatsapp.com'],
    path: /^\/(invite\/)?[A-Za-z0-9]+\/?$/,
    showsPhoneNumbers: true,
  },
  {
    key: 'discord',
    label: 'Discord',
    hosts: ['discord.gg'],
    path: /^\/[A-Za-z0-9-]+\/?$/,
    showsPhoneNumbers: false,
  },
  {
    key: 'discord',
    label: 'Discord',
    hosts: ['discord.com'],
    path: /^\/invite\/[A-Za-z0-9-]+\/?$/,
    showsPhoneNumbers: false,
  },
  {
    key: 'telegram',
    label: 'Telegram',
    hosts: ['t.me', 'telegram.me'],
    // A private invite (`/+code`, `/joinchat/code`) or a public username that is not
    // one of Telegram's action paths.
    path: new RegExp(
      `^/(\\+[A-Za-z0-9_-]+|joinchat/[A-Za-z0-9_-]+|(?!(?:${TELEGRAM_RESERVED.join('|')})/?$)[A-Za-z][A-Za-z0-9_]{3,31})/?$`,
      'i',
    ),
    showsPhoneNumbers: false,
  },
  {
    key: 'signal',
    label: 'Signal',
    hosts: ['signal.group', 'signal.me'],
    // Signal puts the group (or the person) in the fragment.
    path: /^\/#.+$/,
    showsPhoneNumbers: false,
  },
];

/**
 * The link type of a valid chat link, or null. Valid means: `https://`, no user
 * name or password, no port, no query string, a known host and an invite-shaped
 * path (a fragment only where the path rule asks for one), at most 300 characters.
 * Use it to decide whether to show a stored link and how to label it.
 */
export function chatLinkType(value: string | null | undefined): ChatLinkType | null {
  const v = value?.trim();
  if (!v || v.length > CHAT_LINK_MAX) return null;
  // Parsed by hand, the same way in Node, browsers and React Native. Only URL-safe
  // characters (no spaces or backslashes, which browsers read as slashes), and the
  // host part is a bare host name: no `user:pass@`, no `:port`, no `%` tricks.
  if (!/^[A-Za-z0-9\-._~:/?#@!$&'()*+,;=%]+$/.test(v)) return null;
  const m = /^https:\/\/([A-Za-z0-9.-]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(v);
  // No query string on any type: none of the invite formats needs one, and a query
  // is how a link carries an action (`t.me/share?url=`) or tracking.
  if (!m || m[3] !== undefined) return null;
  const host = m[1]!.toLowerCase();
  const target = `${m[2] ?? '/'}${m[4] ?? ''}`;
  return (
    CHAT_LINK_TYPES.find((type) => type.hosts.includes(host) && type.path.test(target)) ?? null
  );
}

/** Only the parts of a link that are safe to log: its type and host, never the code. */
export function chatLinkSummary(value: string): { linkType: string; linkHost: string } | null {
  const type = chatLinkType(value);
  const host = /^https:\/\/([A-Za-z0-9.-]+)/i.exec(value.trim())?.[1]?.toLowerCase();
  return type && host ? { linkType: type.key, linkHost: host } : null;
}

/** WhatsApp's invite hosts: the one type whose query string is dropped on save. */
const WHATSAPP_HOSTS = CHAT_LINK_TYPES.filter((t) => t.key === 'whatsapp').flatMap((t) => t.hosts);

/**
 * A link as it is stored. A WhatsApp invite is its path alone, and WhatsApp's own
 * share sheet may add a query string to it (for example `?mode=ac_t`; **UNVERIFIED**,
 * OQ-22), so a WhatsApp link loses its query string and fragment. Every other type
 * is only trimmed: a query on those is refused (chatLinkType).
 */
export function normaliseChatLink(value: string): string {
  const v = value.trim();
  const m = /^https:\/\/([A-Za-z0-9.-]+)(\/[^?#]*)?[?#]/i.exec(v);
  if (m && WHATSAPP_HOSTS.includes(m[1]!.toLowerCase())) return `https://${m[1]}${m[2] ?? ''}`;
  return v;
}

/** The link would pass without its query string: tell the host to cut it off. */
function onlyTheQueryIsWrong(value: string): boolean {
  const m = /^([^?#]*)\?[^#]*(#.*)?$/.exec(value);
  return !!m && chatLinkType(`${m[1]}${m[2] ?? ''}`) !== null;
}

/**
 * The value of a chat link field: trimmed, an empty string clears it (null),
 * anything else must be a known chat link. Stored as typed (trimmed), except that a
 * WhatsApp link drops its query string and fragment (normaliseChatLink), so what
 * was checked is what is shown. A query string on any other type is refused with
 * `<errorKey>Query`, which says to remove everything from the question mark on.
 */
export function chatLinkValue(errorKey: string) {
  return (
    z
      .string()
      .trim()
      // A loose cap before any parsing; the real limit applies to what is stored.
      .max(CHAT_LINK_MAX * 4, errorKey)
      .transform(normaliseChatLink)
      .superRefine((v, ctx) => {
        if (v === '' || (v.length <= CHAT_LINK_MAX && chatLinkType(v) !== null)) return;
        const query = v.length <= CHAT_LINK_MAX && onlyTheQueryIsWrong(v);
        ctx.addIssue({ code: 'custom', message: query ? `${errorKey}Query` : errorKey });
      })
      .nullable()
      .transform((v) => v || null)
  );
}

/** The same, optional: a form or update that doesn't send it leaves it alone. */
export function chatLinkField(errorKey: string) {
  return chatLinkValue(errorKey).optional();
}
