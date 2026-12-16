import { t } from '@outpost/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({
  open: false,
  apiCalls: 0,
  fail: false,
  data: undefined as unknown,
}));
vi.mock('@/lib/api', () => ({
  currentMe: async () => ({ roles: ['moderator'] }),
  serverApi: async () => ({
    GET: async () => {
      state.apiCalls += 1;
      return state.fail ? { data: undefined } : { data: state.data ?? [] };
    },
  }),
}));
vi.mock('./venue-forms', () => ({ AddVendorForm: () => null, EditVendorForm: () => null }));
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
const { VenuesTab } = await import('./venues');

beforeEach(() => {
  state.open = false;
  state.apiCalls = 0;
  state.fail = false;
  state.data = undefined;
});

describe('Venues tab', () => {
  it('says the list failed to load, with a retry, instead of "No venues yet."', async () => {
    state.fail = true;
    const html = renderToStaticMarkup(await VenuesTab({ q: 'vern' }));
    expect(html).toContain(t('adminVenues.loadFailed').replace(/'/g, '&#x27;'));
    expect(html).toContain('href="/admin?tab=venues&amp;q=vern"');
    expect(html).not.toContain(t('adminVenues.empty'));
  });

  it('isolates each saved name, so one from before #103 cannot reorder the line', async () => {
    const rlo = '‮';
    state.data = {
      items: [
        {
          id: 'v1',
          name: `${rlo}Vern's`,
          venues: [
            { id: 'p1', name: `${rlo}Back room` },
            { id: 'p2', name: 'Patio' },
          ],
          status: 'active',
          contactEmail: null,
          optedOut: false,
          checkMethod: 'phone',
          checkedAt: '2026-12-01T18:00:00Z',
          checkNote: null,
          flags: 0,
          lastSendFailureAt: null,
        },
      ],
      nextCursor: null,
    };
    const html = renderToStaticMarkup(await VenuesTab({}));
    expect(html).toContain(`⁨${rlo}Back room⁩, ⁨Patio⁩`);
    expect(html).toContain(`⁨${rlo}Vern&#x27;s⁩`);
    expect(html).not.toMatch(/[^⁨]‮/);
  });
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
