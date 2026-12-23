import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const settings: { SUPPORT_EMAIL?: string } = {};
vi.mock('@/lib/env', () => ({ env: () => settings }));
vi.mock('@/lib/api', () => ({ hasSession: async () => false }));

const { default: HelpPage } = await import('@/app/help/page');
const { default: TermsPage } = await import('@/app/help/terms/page');
const { AppealContact } = await import('./support-contact');

const ADDRESS = 'help@outpost.example';
beforeEach(() => delete settings.SUPPORT_EMAIL);

describe('support address', () => {
  it('is on the help page and the legal pages once set', async () => {
    settings.SUPPORT_EMAIL = ADDRESS;
    const help = renderToStaticMarkup(await HelpPage());
    expect(help).toContain(`href="mailto:${ADDRESS}"`);
    // Someone in a photo without an account has nowhere else to ask.
    expect(help).toContain('have an account');
    expect(help).not.toContain('not set up yet');
    expect(renderToStaticMarkup(<TermsPage />)).toContain(`href="mailto:${ADDRESS}"`);
    expect(renderToStaticMarkup(<AppealContact email={ADDRESS} />)).toContain(ADDRESS);
  });

  it('leaves no link and no promise behind while it is not', async () => {
    const help = renderToStaticMarkup(await HelpPage());
    expect(help).not.toContain('mailto:');
    expect(help).not.toContain('have an account');
    expect(help).toContain('not set up yet');
    expect(renderToStaticMarkup(<TermsPage />)).not.toContain('mailto:');
    expect(renderToStaticMarkup(<AppealContact email={undefined} />)).toBe('');
  });
});
