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
 * The link type registry (messaging-platform-integrations.md, Architecture).
 * Adding a platform is one more line. Invite code shapes are deliberately loose:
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
    path: /^\/(\+[A-Za-z0-9_-]+|joinchat\/[A-Za-z0-9_-]+|[A-Za-z][A-Za-z0-9_]{3,31})\/?$/,
    showsPhoneNumbers: false,
  },
  {
    key: 'signal',
    label: 'Signal',
    hosts: ['signal.group', 'signal.me'],
    path: /^\/#.+$/,
    showsPhoneNumbers: false,
  },
];

/**
 * The link type of a valid chat link, or null. Valid means: `https://`, no user
 * name or password, no port, a known host and an invite-shaped path, at most 300
 * characters. Use it to decide whether to show a stored link and how to label it.
 */
export function chatLinkType(value: string | null | undefined): ChatLinkType | null {
  const v = value?.trim();
  if (!v || v.length > CHAT_LINK_MAX) return null;
  // Parsed by hand, the same way in Node, browsers and React Native. Only URL-safe
  // characters (no spaces or backslashes, which browsers read as slashes), and the
  // host part is a bare host name: no `user:pass@`, no `:port`, no `%` tricks.
  if (!/^[A-Za-z0-9\-._~:/?#@!$&'()*+,;=%]+$/.test(v)) return null;
  const m = /^https:\/\/([A-Za-z0-9.-]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(v);
  if (!m) return null;
  const host = m[1]!.toLowerCase();
  const target = `${m[2] ?? '/'}${m[4] ?? ''}`;
  return (
    CHAT_LINK_TYPES.find((type) => type.hosts.includes(host) && type.path.test(target)) ?? null
  );
}

/**
 * The form and API field: trimmed, an empty string clears it (null), anything
 * else must be a known chat link. Stored as typed (trimmed), so what was checked
 * is what is shown.
 */
export function chatLinkField(errorKey: string) {
  return z
    .string()
    .trim()
    .max(CHAT_LINK_MAX, errorKey)
    .refine((v) => v === '' || chatLinkType(v) !== null, errorKey)
    .nullable()
    .transform((v) => v || null)
    .optional();
}
