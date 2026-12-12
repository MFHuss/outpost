import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { chatLinkType } from '@outpost/validation';
import { ChatLinkButton, ChatNotice } from './chat-link';
import { ShareButtons } from './share-buttons';

const WHATSAPP = 'https://chat.whatsapp.com/Fk3Lq9ZpX2r8Bq1mN0aBcD';
const DISCORD = 'https://discord.gg/bowriver';

describe('ChatLinkButton', () => {
  it('labels the button by link type', () => {
    expect(renderToStaticMarkup(<ChatLinkButton link={WHATSAPP} host={false} />)).toContain(
      'Keep talking: join the WhatsApp group',
    );
    expect(renderToStaticMarkup(<ChatLinkButton link={DISCORD} host={false} />)).toContain(
      'Keep talking: join the Discord group',
    );
  });

  it('renders nothing for a link the registry does not accept', () => {
    expect(
      renderToStaticMarkup(<ChatLinkButton link="https://example.com/group" host={false} />),
    ).toBe('');
    expect(renderToStaticMarkup(<ChatLinkButton link="javascript:alert(1)" host />)).toBe('');
  });
});

describe('ChatNotice', () => {
  it('warns about phone numbers for WhatsApp', () => {
    const html = renderToStaticMarkup(
      <ChatNotice type={chatLinkType(WHATSAPP)!} href={WHATSAPP} />,
    );
    expect(html).toContain('Before you join the group');
    expect(html).toContain('can see the phone numbers of the other members');
    expect(html).toContain('Continue to WhatsApp');
    expect(html).toContain('Not now');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('uses the softer wording for the other apps', () => {
    const html = renderToStaticMarkup(<ChatNotice type={chatLinkType(DISCORD)!} href={DISCORD} />);
    expect(html).toContain('may see your username or phone number');
    expect(html).not.toContain('phone numbers of the other members');
    expect(html).toContain('Continue to Discord');
  });
});

describe('ShareButtons', () => {
  it('shares the public URL to WhatsApp and Telegram, encoded, with nothing added', () => {
    const url = 'https://outpost.example/e/trivia-k3m9qa';
    const html = renderToStaticMarkup(
      <ShareButtons url={url} title="Trivia & wings at Ship #2, Fahad's pick" />,
    );
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) =>
      // Undo React's HTML attribute escaping to get the href the browser sees.
      m[1]!.replaceAll('&amp;', '&').replaceAll('&#x27;', "'"),
    );
    const wa = new URL(hrefs.find((h) => h.startsWith('https://wa.me/'))!);
    const tg = new URL(hrefs.find((h) => h.startsWith('https://t.me/share/url'))!);
    expect(wa.searchParams.get('text')).toBe(
      `Trivia & wings at Ship #2, Fahad's pick on Outpost ${url}`,
    );
    expect(tg.searchParams.get('url')).toBe(url);
    expect(tg.searchParams.get('text')).toBe("Trivia & wings at Ship #2, Fahad's pick on Outpost");
    expect([...tg.searchParams.keys()]).toEqual(['url', 'text']);
  });
});
