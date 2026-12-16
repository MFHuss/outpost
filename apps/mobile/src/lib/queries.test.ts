import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

// The cache invalidation rules only; the API client and session are not needed.
const unwrap = vi.fn(async () => ({ refunded: 0 }));
vi.mock('./api', () => ({
  api: { GET: vi.fn() },
  unwrap,
  ApiRequestError: class extends Error {},
}));
vi.mock('./session', () => ({ useSessionStatus: () => 'signedIn' }));
vi.mock('./config', () => ({ config: { stripePublishableKey: null } }));

const { keys, refreshEventChanged, refreshSocial, socialKeys } = await import('./queries');
const { payKeys, refreshPaidEvent } = await import('./payments');
const { cancelImpactQuery, manageKeys, refreshManaged } = await import('./manage');

function seeded(queryKeys: readonly (readonly unknown[])[]) {
  const qc = new QueryClient();
  for (const key of queryKeys) qc.setQueryData(key, {});
  return qc;
}

const invalidated = (qc: QueryClient, key: readonly unknown[]) =>
  qc.getQueryState(key)?.isInvalidated ?? false;

describe('refreshEventChanged', () => {
  it('reaches Home as well as the event, plans and explore (join, leave, cancel, publish)', async () => {
    const all = [
      keys.event('run-club'),
      keys.plansTab('going'),
      ['explore', { tag: 'running' }],
      socialKeys.home,
    ];
    const qc = seeded(all);
    await refreshEventChanged(qc, 'run-club');
    for (const key of all) expect(invalidated(qc, key)).toBe(true);
  });
});

describe('refreshPaidEvent', () => {
  it('reloads the payment panel too, for a pull to refresh on a paid event page', async () => {
    const all = [
      keys.event('bow-river-swim'),
      payKeys.mine('e1'),
      payKeys.preview('e1'),
      payKeys.cards,
      socialKeys.home,
    ];
    const qc = seeded([...all, payKeys.mine('other')]);
    await refreshPaidEvent(qc, 'e1', 'bow-river-swim');
    for (const key of all) expect(invalidated(qc, key)).toBe(true);
    expect(invalidated(qc, payKeys.mine('other'))).toBe(false);
  });
});

describe('refreshManaged', () => {
  it('reloads the manage screen and the event after a visit to the website', async () => {
    const all = [manageKeys.manage('e1'), keys.event('run-club'), keys.plans, payKeys.payouts];
    const qc = seeded(all);
    await refreshManaged(qc, 'e1', 'run-club');
    for (const key of all) expect(invalidated(qc, key)).toBe(true);
  });
});

describe('cancelImpactQuery', () => {
  it('fetches again when the cancel card reopens within the 30-second default (E016)', async () => {
    // The app's own default (_layout.tsx), and an observer that stays, like the mounted card.
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    const card = new QueryObserver(qc, cancelImpactQuery('e1', false));
    const stop = card.subscribe(() => {});
    unwrap.mockClear();

    const fetched = () => qc.getQueryState(manageKeys.impact('e1'))?.dataUpdateCount ?? 0;
    card.setOptions(cancelImpactQuery('e1', true));
    await vi.waitFor(() => expect(fetched()).toBe(1));
    card.setOptions(cancelImpactQuery('e1', false));
    card.setOptions(cancelImpactQuery('e1', true));
    await vi.waitFor(() => expect(fetched()).toBe(2));
    expect(unwrap).toHaveBeenCalledTimes(2);
    stop();
  });
});

describe('refreshSocial', () => {
  it('reaches Explore and event pages, so a block hides that person there', async () => {
    const qc = seeded([['explore', {}], keys.event('run-club')]);
    await refreshSocial(qc);
    expect(invalidated(qc, ['explore', {}])).toBe(true);
    expect(invalidated(qc, keys.event('run-club'))).toBe(true);
  });
});
