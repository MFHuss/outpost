import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const me = vi.hoisted(() => ({ value: null as { roles: string[] } | null }));
vi.mock('@/lib/api', () => ({ currentMe: async () => me.value }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const { default: Page } = await import('./page');

beforeEach(() => {
  me.value = null;
});

// The proxy locks every /admin path for everyone, so this page must not tell a member that staff tools exist.
describe('sign-in-again page', () => {
  it('is a plain 404 for a member and for someone signed out', async () => {
    me.value = { roles: [] };
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_NOT_FOUND');
    me.value = { roles: ['host'] };
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_NOT_FOUND');
    me.value = null;
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('shows a moderator a link back to the tab they were on', async () => {
    me.value = { roles: ['moderator'] };
    const tree = await Page({ searchParams: Promise.resolve({ tab: 'people' }) });
    expect(JSON.stringify(tree)).toContain('next=%2Fadmin%3Ftab%3Dpeople');
  });
});
