import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const session = vi.hoisted(() => ({ value: false, cookies: new Set<string>() }));
vi.mock('@/lib/api', () => ({ hasSession: async () => session.value }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ has: (name: string) => session.cookies.has(name) }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

process.env.APP_URL ??= 'http://localhost:3000';
process.env.API_URL ??= 'http://localhost:4000';
process.env.AUTH_MODE ??= 'local';
const { default: Page } = await import('./page');
const { t } = await import('@outpost/i18n');
const { cookieNames } = await import('@/lib/session');

beforeEach(() => {
  session.value = false;
  session.cookies.clear();
});

const conflictCookie = () => cookieNames(process.env.APP_URL!).conflict;

describe('welcome page', () => {
  it('explains a conflict to someone who is signed out (E013: it comes back from /logout)', async () => {
    session.cookies.add(conflictCookie());
    const tree = await Page({ searchParams: Promise.resolve({}) });
    expect(JSON.stringify(tree)).toContain(t('errors.emailInUseOtherMethod'));
  });

  it('says nothing of a conflict from the address alone', async () => {
    const tree = await Page({ searchParams: Promise.resolve({ signIn: 'conflict' }) });
    expect(JSON.stringify(tree)).not.toContain(t('errors.emailInUseOtherMethod'));
  });

  it('sends a signed-in person on', async () => {
    session.value = true;
    session.cookies.add(conflictCookie());
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'REDIRECT /onboarding',
    );
  });
});
