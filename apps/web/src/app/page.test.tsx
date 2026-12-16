import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const session = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/api', () => ({ hasSession: async () => session.value }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const { default: Page } = await import('./page');
const { t } = await import('@outpost/i18n');

beforeEach(() => {
  session.value = false;
});

describe('welcome page', () => {
  it('explains a conflict to someone who is signed out', async () => {
    const tree = await Page({ searchParams: Promise.resolve({ signIn: 'conflict' }) });
    expect(JSON.stringify(tree)).toContain(t('errors.emailInUseOtherMethod'));
  });

  it('sends a signed-in person on, even with ?signIn=conflict in the address', async () => {
    session.value = true;
    await expect(Page({ searchParams: Promise.resolve({ signIn: 'conflict' }) })).rejects.toThrow(
      'REDIRECT /onboarding',
    );
  });
});
