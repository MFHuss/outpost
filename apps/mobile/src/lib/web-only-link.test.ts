import { describe, expect, it } from 'vitest';
import { webOnlyLink } from './web-only-link';

const WEB = 'https://outpost.example';

describe('webOnlyLink', () => {
  it('sends the edit page and the calendar file to the browser, with the event page underneath', () => {
    expect(webOnlyLink('https://outpost.example/e/bow-river-swim/edit', WEB)).toEqual({
      webUrl: 'https://outpost.example/e/bow-river-swim/edit',
      appPath: '/e/bow-river-swim',
    });
    expect(webOnlyLink('/e/bow-river-swim/calendar.ics', WEB)).toEqual({
      webUrl: 'https://outpost.example/e/bow-river-swim/calendar.ics',
      appPath: '/e/bow-river-swim',
    });
  });

  it('leaves the event page and everything else to the app', () => {
    expect(webOnlyLink('https://outpost.example/e/bow-river-swim', WEB)).toBeNull();
    expect(webOnlyLink('/e/bow-river-swim?invite=abc', WEB)).toBeNull();
    expect(webOnlyLink('/e/bow-river-swim/manage', WEB)).toBeNull();
    expect(webOnlyLink('outpost://auth/callback?code=x', WEB)).toBeNull();
  });

  it('never opens a page on another host', () => {
    expect(webOnlyLink('https://evil.example/e/bow-river-swim/edit?x=1', WEB)?.webUrl).toBe(
      'https://outpost.example/e/bow-river-swim/edit?x=1',
    );
  });

  it('never hands a custom-scheme URL to the browser', () => {
    expect(webOnlyLink('outpost://e/bow-river-swim/edit', WEB)).toBeNull();
    expect(webOnlyLink('outpost:///e/bow-river-swim/edit', WEB)?.webUrl).toBe(
      'https://outpost.example/e/bow-river-swim/edit',
    );
  });
});
