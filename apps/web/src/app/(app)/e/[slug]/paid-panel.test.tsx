// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '@outpost/i18n';
import type { PaidPanelProps } from './paid-panel';

// The commit waits until the test lets it finish, as in join-panel.test.tsx: the new
// status can arrive while the action is still running.
let finish: (result: object) => void = () => {};
const commitPaid = vi.fn(() => new Promise<object>((resolve) => (finish = resolve)));
const giveUpSpot = vi.fn(async () => ({ done: true }));
vi.mock('../../pay-actions', () => ({
  commitPaid: () => commitPaid(),
  giveUpSpot: () => giveUpSpot(),
  getCancelPreview: async () => ({ preview: { paidCents: 0, refundCents: 0 } }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

const { PaidPanel } = await import('./paid-panel');

afterEach(cleanup);

const card = { id: 'pm1', brand: 'visa', last4: '4242', expMonth: 4, expYear: 2030 };
const props = {
  eventId: 'e1',
  slug: 'thursday-paid-pickleball',
  eventStatus: 'open',
  joinable: true,
  spots: { taken: 1, max: 6, min: 2, open: 5 },
  price: {
    currency: 'CAD',
    priceCents: 1500,
    feeCents: 150,
    allInCents: 1650,
    refundPolicy: 'none',
    goNoGoAt: '2027-01-05T19:00:00.000Z',
  },
  mine: { status: 'none' },
  cards: [card],
  provider: { provider: 'fake' },
} as unknown as PaidPanelProps;
const mine = (m: object) => m as PaidPanelProps['mine'];
const going = mine({ status: 'going', paymentState: 'committed' });

const press = (el: HTMLElement) => act(async () => fireEvent.click(el));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const commit = () => screen.getAllByRole('button').at(-1)!;

describe('PaidPanel after the host cancels', () => {
  const none = { chargedCents: 0, refundedCents: 0, refundPendingCents: 0, paymentChecking: false };
  const show = (m: object) =>
    render(<PaidPanel {...props} eventStatus="cancelled_by_host" mine={mine({ ...none, ...m })} />);

  it('says a released hold was released', () => {
    show({ status: 'going', paymentState: 'released', holdOutcome: 'placed' });
    expect(screen.getByText(t('pay.state_released'))).toBeTruthy();
  });

  it('says only the refund to someone who was charged', () => {
    show({ status: 'cancelled', paymentState: 'refunded', refundedCents: 1500 });
    expect(screen.getByText(t('pay.refunded', { amount: '$15.00' }))).toBeTruthy();
    expect(screen.queryByText(/hold|Nothing was charged/)).toBeNull();
  });
});

describe('PaidPanel while an earlier payment is being checked', () => {
  const show = (paymentState: string, paymentChecking: boolean) =>
    render(
      <PaidPanel {...props} mine={mine({ status: 'going', paymentState, paymentChecking })} />,
    );

  it('says so, and promises nothing about a charge', () => {
    show('committed', true);
    expect(screen.getByText(t('pay.checking'))).toBeTruthy();
    expect(screen.queryByText(/unless it happens/)).toBeNull();
  });

  it('names the hold there is now as well', () => {
    show('held', true);
    expect(screen.getByText(/^A hold of .* is on your card\. We're still checking/)).toBeTruthy();
    expect(screen.queryByText(/unless it happens/)).toBeNull();
  });

  it('says nothing is charged unless it happens once it is settled', () => {
    show('committed', false);
    expect(screen.getByText(t('pay.state_committed'))).toBeTruthy();
  });
});

describe('PaidPanel focus', () => {
  it('moves focus to "You\'re in", read with what happens to the card, after paying', async () => {
    const { rerender } = render(<PaidPanel {...props} />);
    await press(commit());
    expect(commitPaid).toHaveBeenCalled();
    rerender(<PaidPanel {...props} mine={going} />);
    await act(async () => finish({ done: true }));
    const joined = screen.getByRole('group', {
      name: `${t('event.youreIn')} ${t('pay.state_committed')}`,
    });
    expect(document.activeElement).toBe(joined);
  });

  it('leaves focus alone when the status changes on its own', () => {
    const { rerender } = render(<PaidPanel {...props} />);
    rerender(<PaidPanel {...props} mine={going} />);
    expect(document.activeElement).toBe(document.body);
  });

  it('stops waiting when the commit is refused', async () => {
    const { rerender } = render(<PaidPanel {...props} />);
    await press(commit());
    await act(async () => finish({ error: 'errors.generic' }));
    expect(screen.getByRole('alert')).toBeTruthy();
    rerender(<PaidPanel {...props} mine={going} />);
    expect(document.activeElement).toBe(document.body);
  });

  it('moves into the leave sheet, back to Leave, and to the join button after leaving', async () => {
    const { rerender } = render(<PaidPanel {...props} mine={going} />);
    await press(button(t('event.leave')));
    expect(document.activeElement).toBe(screen.getByRole('group', { name: t('pay.cancelTitle') }));
    await press(button(t('pay.keepSpot')));
    expect(document.activeElement).toBe(button(t('event.leave')));

    await press(button(t('event.leave')));
    await press(button(t('pay.cancelYes')));
    expect(giveUpSpot).toHaveBeenCalled();
    rerender(<PaidPanel {...props} mine={mine({ status: 'cancelled' })} />);
    expect(document.activeElement).toBe(commit());
  });
});
