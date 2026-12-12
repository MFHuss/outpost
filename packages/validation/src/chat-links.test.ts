import { describe, expect, it } from 'vitest';
import {
  chatLinkSummary,
  chatLinkType,
  CHAT_LINK_MAX,
  normaliseChatLink,
  TELEGRAM_RESERVED,
} from './chat-links.js';
import { communityInputSchema, communityUpdateSchema } from './communities.js';
import { eventChatLinkSchema, eventUpdateSchema } from './events.js';
import { shareWeekText, SHARE_WEEK_MAX, telegramShareUrl, whatsAppShareUrl } from './share.js';

const good: [string, string][] = [
  ['https://chat.whatsapp.com/Fk3Lq9ZpX2r8Bq1mN0aBcD', 'whatsapp'],
  ['https://chat.whatsapp.com/invite/Fk3Lq9ZpX2r8Bq1mN0aBcD', 'whatsapp'],
  ['https://discord.gg/bowriver', 'discord'],
  ['https://discord.com/invite/bow-river-run', 'discord'],
  ['https://t.me/+AbCdEf123_x', 'telegram'],
  ['https://t.me/joinchat/AbCdEf123', 'telegram'],
  ['https://t.me/yyc_runners', 'telegram'],
  ['https://telegram.me/yyc_runners', 'telegram'],
  ['https://signal.group/#CjQKIPXh3aBcDeF', 'signal'],
  ['https://signal.me/#eu/abcdef', 'signal'],
  ['  https://chat.whatsapp.com/Fk3Lq9ZpX2r8  ', 'whatsapp'],
];

const bad = [
  'http://chat.whatsapp.com/Fk3Lq9ZpX2r8',
  'javascript:alert(1)',
  'data:text/html,hi',
  'ftp://chat.whatsapp.com/abc',
  'https://chat.whatsapp.com.evil.example/abc',
  'https://whatsapp.com.chat.example/abc',
  'https://evil.example/chat.whatsapp.com/abc',
  'https://user:pass@chat.whatsapp.com/abc',
  'https://me@chat.whatsapp.com/abc',
  'https://chat.whatsapp.com:8443/abc',
  'https://chat.whatsapp.com/',
  'https://www.whatsapp.com/abc',
  'https://discord.com/channels/1/2',
  'https://discord.com/',
  'https://signal.group/',
  'https://t.me/share/url?url=x',
  'https://example.com/group',
  `https://chat.whatsapp.com/${'a'.repeat(CHAT_LINK_MAX)}`,
  'not a link',
];

describe('chat link registry', () => {
  it.each(good)('accepts %s', (link, key) => {
    expect(chatLinkType(link)?.key).toBe(key);
  });

  it.each(bad)('rejects %s', (link) => {
    expect(chatLinkType(link)).toBeNull();
  });

  it('only WhatsApp carries the phone number notice', () => {
    expect(chatLinkType(good[0]![0])?.showsPhoneNumbers).toBe(true);
    expect(chatLinkType('https://discord.gg/bowriver')?.showsPhoneNumbers).toBe(false);
  });
});

describe('chat link fields', () => {
  const schemas = {
    event: (v: unknown) => eventUpdateSchema.safeParse({ chatLink: v }),
    eventChatLink: (v: unknown) => eventChatLinkSchema.safeParse({ chatLink: v }),
    community: (v: unknown) => communityUpdateSchema.safeParse({ chatLink: v }),
  };

  it.each(Object.entries(schemas))('%s: accepts a known link, trimmed', (_, parse) => {
    const r = parse('  https://chat.whatsapp.com/Fk3Lq9ZpX2r8 ');
    expect(r.success && r.data.chatLink).toBe('https://chat.whatsapp.com/Fk3Lq9ZpX2r8');
  });

  it.each(Object.entries(schemas))('%s: an empty string or null clears it', (_, parse) => {
    for (const v of ['', '   ', null]) {
      const r = parse(v);
      expect(r.success && r.data.chatLink).toBeNull();
    }
  });

  it.each(Object.entries(schemas))(
    '%s: rejects unknown hosts with the error key',
    (name, parse) => {
      const r = parse('https://example.com/group');
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.message).toBe(
        name === 'community' ? 'errors.community.chatLink' : 'errors.event.chatLink',
      );
    },
  );

  // OQ-22: WhatsApp may hand out the invite with `?mode=...` on it (UNVERIFIED).
  it.each(Object.entries(schemas))(
    '%s: stores a WhatsApp link without its query string or fragment',
    (_, parse) => {
      for (const pasted of [
        'https://chat.whatsapp.com/Fk3Lq9ZpX2r8?mode=ac_t',
        ' https://chat.whatsapp.com/Fk3Lq9ZpX2r8?mode=ac_t&x=1#top ',
        'https://chat.whatsapp.com/Fk3Lq9ZpX2r8#frag',
        'https://chat.whatsapp.com/Fk3Lq9ZpX2r8?utm=a b',
      ]) {
        const r = parse(pasted);
        expect([pasted, r.success && r.data.chatLink]).toEqual([
          pasted,
          'https://chat.whatsapp.com/Fk3Lq9ZpX2r8',
        ]);
      }
      // Stripping never makes a bad link good.
      for (const bad of [
        'https://chat.whatsapp.com/?mode=ac_t',
        'https://chat.whatsapp.com?x@evil.example/abc',
        'http://chat.whatsapp.com/Fk3Lq9ZpX2r8?mode=ac_t',
        'https://chat.whatsapp.com.evil.example/abc?mode=ac_t',
      ]) {
        expect([bad, parse(bad).success]).toEqual([bad, false]);
      }
    },
  );

  it.each(Object.entries(schemas))(
    '%s: refuses a query string on the other types, saying to remove it',
    (name, parse) => {
      const key = name === 'community' ? 'errors.community.chatLink' : 'errors.event.chatLink';
      for (const link of [
        'https://discord.gg/bowriver?event=1',
        'https://t.me/+AbCdEf123?start=x',
        'https://signal.group/?x=1#CjQKIPXh3aBcDeF',
      ]) {
        const r = parse(link);
        expect([link, r.error?.issues[0]?.message]).toEqual([link, `${key}Query`]);
      }
      // A link that is wrong anyway gets the plain message.
      expect(parse('https://example.com/group?x=1').error?.issues[0]?.message).toBe(key);
      expect(parse('https://t.me/share/url?url=x').error?.issues[0]?.message).toBe(key);
    },
  );

  it('keeps the stored-link check strict: a WhatsApp query is still not shown', () => {
    expect(chatLinkType('https://chat.whatsapp.com/Fk3Lq9ZpX2r8?mode=ac_t')).toBeNull();
    expect(normaliseChatLink('https://discord.gg/bowriver?event=1')).toBe(
      'https://discord.gg/bowriver?event=1',
    );
  });

  it('leaves the field alone when it is not sent', () => {
    expect(eventUpdateSchema.parse({ title: 'Trivia night' }).chatLink).toBeUndefined();
    expect(communityUpdateSchema.parse({ name: 'Bow River Run Club' }).chatLink).toBeUndefined();
  });

  it('works on a new community', () => {
    const r = communityInputSchema.safeParse({
      name: 'Bow River Run Club',
      description: '',
      tagIds: [],
      joinPolicy: 'open',
      memberListVisibility: 'public',
      chatLink: 'https://evil.example/x',
    });
    expect(r.success).toBe(false);
  });
});

describe('share links', () => {
  const url = 'https://outpost.example/e/trivia-k3m9qa';
  const text = "Trivia & wings at Ship #2, Fahad's pick";

  it('encodes Telegram text with spaces, &, # and an apostrophe', () => {
    const link = telegramShareUrl(text, url);
    expect(link).toBe(
      "https://t.me/share/url?url=https%3A%2F%2Foutpost.example%2Fe%2Ftrivia-k3m9qa&text=Trivia%20%26%20wings%20at%20Ship%20%232%2C%20Fahad's%20pick",
    );
    const [, query] = link.split('?');
    const params = Object.fromEntries(
      query!.split('&').map((kv) => kv.split('=').map(decodeURIComponent) as [string, string]),
    );
    expect(params).toEqual({ url, text });
  });

  it('puts the text and the link in one WhatsApp message', () => {
    const link = whatsAppShareUrl(text, url);
    expect(link.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(link.slice('https://wa.me/?text='.length))).toBe(`${text} ${url}`);
  });

  it('"Share this week" keeps three events at most and stays under the limit', () => {
    const lines = ['a', 'b', 'c', 'd'].map((x) => `Sunday 10K ${x}. Join here: ${url}`);
    expect(shareWeekText('Bow River Run Club this week:', lines)?.split('\n')).toHaveLength(4);
    const long = ['x'.repeat(400), 'y'.repeat(400), 'z'.repeat(400)];
    const text2 = shareWeekText('Heading', long)!;
    expect(text2.length).toBeLessThanOrEqual(SHARE_WEEK_MAX);
    expect(text2.split('\n')).toHaveLength(3);
    expect(shareWeekText('Heading', [])).toBeNull();
  });
});

describe('review fixes (PR #52)', () => {
  it.each([...TELEGRAM_RESERVED])('rejects the Telegram action path t.me/%s', (path) => {
    expect(chatLinkType('https://t.me/' + path)).toBeNull();
    expect(chatLinkType('https://t.me/' + path.toUpperCase())).toBeNull();
  });

  it.each([
    'https://t.me/proxy?server=1.2.3.4&port=443&secret=abc',
    'https://t.me/socks?server=1.2.3.4&port=1080',
    'https://t.me/share?url=https://evil.example',
    'https://t.me/share/url?url=https://evil.example',
    'https://t.me/s/yyc_runners',
    'https://t.me/c/123456/7',
    'https://t.me/joinchat',
    'https://t.me/addstickers/SomeSet',
  ])('rejects %s', (link) => {
    expect(chatLinkType(link)).toBeNull();
  });

  it.each([
    'https://chat.whatsapp.com/Fk3Lq9ZpX2r8?mode=r_c',
    'https://chat.whatsapp.com/Fk3Lq9ZpX2r8#x',
    'https://discord.gg/bowriver?ref=x',
    'https://discord.com/invite/bowriver#x',
    'https://t.me/+AbCdEf123?start=1',
    'https://t.me/yyc_runners#x',
    'https://signal.group/?x=1#CjQKIPXh3aBcDeF',
    'https://signal.group/',
  ])('rejects a query string or a fragment the format does not use: %s', (link) => {
    expect(chatLinkType(link)).toBeNull();
  });

  it('still accepts a username that only starts like a reserved word', () => {
    expect(chatLinkType('https://t.me/proxyrunners')?.key).toBe('telegram');
    expect(chatLinkType('https://t.me/sharethefun')?.key).toBe('telegram');
  });

  it('the PUT body must name chatLink: {} is refused, null and empty clear', () => {
    expect(eventChatLinkSchema.safeParse({}).success).toBe(false);
    expect(eventChatLinkSchema.parse({ chatLink: null }).chatLink).toBeNull();
    expect(eventChatLinkSchema.parse({ chatLink: '' }).chatLink).toBeNull();
  });

  it('summarises a link for logs without its code', () => {
    expect(chatLinkSummary('https://chat.whatsapp.com/Fk3Lq9ZpX2r8')).toEqual({
      linkType: 'whatsapp',
      linkHost: 'chat.whatsapp.com',
    });
    expect(chatLinkSummary('https://example.com/x')).toBeNull();
  });
});
