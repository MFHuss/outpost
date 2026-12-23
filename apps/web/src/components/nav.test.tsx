import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@outpost/i18n';

const at = vi.hoisted(() => ({ pathname: '/home', query: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => at.pathname,
  useSearchParams: () => new URLSearchParams(at.query),
}));

const { currentTab, SignedInHeader } = await import('./nav');

beforeEach(() => {
  at.pathname = '/home';
  at.query = '';
});

const header = (pathname = '/home', props: Partial<Parameters<typeof SignedInHeader>[0]> = {}) => {
  at.pathname = pathname;
  return renderToStaticMarkup(
    <SignedInHeader unread={0} person={{ name: 'Jasmeet Mann' }} {...props} />,
  );
};

/** Where the links marked as the current page go. */
const current = (html: string) => [
  ...new Set(
    [...html.matchAll(/<a[^>]*>/g)]
      .map(([a]) => a)
      .filter((a) => a.includes('aria-current="page"'))
      .map((a) => /href="([^"]+)"/.exec(a)![1]),
  ),
];

describe('the header', () => {
  it.each([
    ['/home', '/home'],
    ['/explore', '/explore'],
    ['/plans', '/plans'],
    ['/you/people', '/you/people'],
    ['/you/crews', '/you/people'],
    ['/you/crews/abc', '/you/people'],
    ['/c', '/you/people'],
    ['/c/bow-river-run-club', '/you/people'],
    ['/you', '/you'],
    ['/you/settings/payouts', '/you'],
    ['/notifications', '/notifications'],
    ['/create', '/create'],
  ])('on %s marks only %s as where you are', (pathname, href) => {
    expect(current(header(pathname))).toEqual([href]);
  });

  it('marks nothing on an event, and is not fooled by a similar path', () => {
    expect(current(header('/e/ski-day'))).toEqual([]);
    expect(currentTab('/create')).toBeUndefined();
    expect(currentTab('/you')).toBeUndefined();
  });

  it('says how many notifications are unread, and above 99 what it shows and the exact number', () => {
    expect(header()).toContain(`aria-label="${t('nav.notifications')}"`);
    const some = header('/home', { unread: 99 });
    expect(some).toContain('>99<');
    expect(some).toContain(
      `aria-label="${t('nav.notifications')}, ${t('nav.unread', { count: 99 })}"`,
    );
    // WCAG 2.5.3: the name contains the words on the button.
    const html = header('/home', { unread: 120 });
    expect(html).toContain('>99+<');
    expect(html).toContain(
      `aria-label="${t('nav.notifications')}, 99+, ${t('nav.unread', { count: 120 })}"`,
    );
  });

  it('shows initials without a photo, and still links to the account while it is being set up', () => {
    expect(header('/home', { person: { name: 'Marie-Thérèse van der Berg Okonkwo' } })).toContain(
      'MV</a>',
    );
    expect(header('/home', { person: null })).toMatch(/href="\/you"/);
  });

  it('names the profile link with the initials it shows, and without them beside a photo', () => {
    expect(header()).toContain(`aria-label="${t('shell.yourProfile')}, JM"`);
    const withPhoto = { name: 'Jasmeet Mann', avatarUrl: 'https://media.example/j.jpg' };
    expect(header('/home', { person: withPhoto })).toContain(
      `aria-label="${t('shell.yourProfile')}"`,
    );
  });

  it('repeats the search only on Explore', () => {
    at.query = 'q=pottery';
    expect(header('/explore')).toContain('value="pottery"');
    expect(header('/home')).not.toContain('value="pottery"');
  });
});
