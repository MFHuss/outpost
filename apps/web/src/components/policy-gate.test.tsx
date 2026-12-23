// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PolicyStatus } from '@outpost/validation';
import { t } from '@outpost/i18n';

const nav = vi.hoisted(() => ({ pathname: '/home', refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => nav,
}));
vi.mock('@/app/(app)/policy-actions', () => ({ acceptPolicies: vi.fn(), putOffPolicies: vi.fn() }));

const { PolicyGate } = await import('./policy-gate');

const ask: PolicyStatus = {
  document: 'terms',
  version: '2027-01-15',
  summary: '',
  acceptedVersion: null,
};
const gate = (asks: PolicyStatus[]) => (
  <PolicyGate asks={asks}>
    <h1>Pickup soccer</h1>
  </PolicyGate>
);
const page = () => screen.queryByRole('heading', { name: 'Pickup soccer' });
const question = () => screen.queryByRole('heading', { name: t('policies.firstTitle') });

beforeEach(() => {
  nav.pathname = '/home';
  nav.refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('PolicyGate', () => {
  it('asks in place of the page, with focus on the heading, then gives the page back', () => {
    const { rerender } = render(gate([ask]));
    expect(page()).toBeNull();
    expect(document.activeElement).toBe(question());

    rerender(gate([]));
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(page());
  });

  it('leaves focus alone when there is nothing to ask', () => {
    render(gate([]));
    expect(page()).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('does not replace a page that is already open, and asks at the next one', () => {
    const { rerender } = render(gate([]));
    rerender(gate([ask]));
    expect(page()).not.toBeNull();

    nav.pathname = '/create';
    rerender(gate([ask]));
    expect(question()).not.toBeNull();
  });

  it('keeps Settings open, and asks again on the way back', () => {
    nav.pathname = '/you/settings';
    const { rerender } = render(gate([ask]));
    expect(page()).not.toBeNull();
    nav.pathname = '/home';
    rerender(gate([ask]));
    expect(question()).not.toBeNull();
  });

  it('checks again while someone moves around, at most every five minutes', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const none: PolicyStatus[] = [];
    const { rerender } = render(gate(none));
    nav.pathname = '/plans';
    rerender(gate(none));
    expect(nav.refresh).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 6 * 60_000);
    nav.pathname = '/explore';
    rerender(gate(none));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('notices an answer from another device when the tab comes back', () => {
    render(gate([ask]));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});
