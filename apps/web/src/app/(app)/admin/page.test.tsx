import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ open: false, apiCalls: 0 }));
vi.mock('@/lib/api', () => ({
  currentMe: async () => ({ roles: ['moderator'] }),
  serverApi: async () => ({
    GET: async () => {
      state.apiCalls += 1;
      return { data: [] };
    },
  }),
}));
vi.mock('@/lib/staff-guard', () => ({ staffConsoleIsOpen: async () => state.open }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('./report-actions', () => ({ ReportActions: () => null }));
vi.mock('./user-lookup', () => ({ UserLookup: () => null }));
vi.mock('./tag-decision', () => ({ TagDecision: () => null }));

const { default: Page } = await import('./page');

beforeEach(() => {
  state.open = false;
  state.apiCalls = 0;
});

describe('admin page lock', () => {
  it('redirects to sign-in-again, keeping an allowed tab, before any console data is read', async () => {
    await expect(Page({ searchParams: Promise.resolve({ tab: 'tags' }) })).rejects.toThrow(
      'REDIRECT /admin/sign-in-again?tab=tags',
    );
    await expect(
      Page({ searchParams: Promise.resolve({ tab: 'https://evil.example' }) }),
    ).rejects.toThrow('REDIRECT /admin/sign-in-again');
    expect(state.apiCalls).toBe(0);
  });

  it('renders when the console is open', async () => {
    state.open = true;
    await expect(Page({ searchParams: Promise.resolve({}) })).resolves.toBeTruthy();
  });
});
