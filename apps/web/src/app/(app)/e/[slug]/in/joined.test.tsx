// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '@outpost/i18n';
import type { EventDetail, MyPayment } from '../view';
import * as S from '../../../home/sample';
import { Joined, type JoinedProps } from './joined';

vi.mock('../../actions', () => ({}));
vi.mock('../../../pay-actions', () => ({}));
vi.mock('../../../social-actions', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

afterEach(cleanup);

/** Wednesday, 10 a.m. The ski day is on Saturday and is decided on Thursday at 7 p.m. */
const NOW = S.NOW;
const going = { role: 'participant', participationStatus: 'going' };
const detail = (over: object = {}) =>
  ({
    ...S.ski,
    visibility: 'open',
    spots: { taken: 7, min: 8, max: 11, open: 4 },
    price: { ...S.ski.price, refundPolicy: 'half' },
    viewer: going,
    attendanceVisibility: 'friends',
    ...over,
  }) as unknown as EventDetail;
const mine = (over: Partial<MyPayment> = {}) =>
  ({
    status: 'going',
    paymentState: 'held',
    amountCents: 3300,
    joinPriceCents: 3300,
    paymentChecking: false,
    ...over,
  }) as MyPayment;
const free = (over: object = {}) => detail({ price: null, ...over });
const enough = { taken: 8, min: 8, max: 11, open: 3 };

describe('the page', () => {
  const show = (event: EventDetail, m: MyPayment | null, over: Partial<JoinedProps> = {}) =>
    render(
      <Joined
        event={event}
        name="Noor"
        paid={
          m && {
            mine: m,
            provider: { provider: 'fake' } as never,
            card: { brand: 'visa', last4: '4242' },
          }
        }
        shareUrl="https://outpost.example/e/ski-day-at-sunshine"
        now={NOW}
        {...over}
      />,
    );
  const h1 = () => screen.getByRole('heading', { level: 1 }).textContent;
  const text = () => document.body.textContent;
  const strip = () => screen.queryByRole('list', { name: t('weekStrip.label') });

  it('leads with the count and the link while a paid plan is short, and focuses the heading', () => {
    show(detail(), mine());
    expect(h1()).toBe("You're in, Noor. That makes 7. One more and it's on.");
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(text()).toContain('Ski day at Sunshine needs 1 more by Thu, 7:00 p.m.');
    expect(text()).toContain('7 of the 8 needed are in.');
    expect(screen.getByRole('link', { name: t('event.shareWhatsApp') })).toBeTruthy();
    expect(text()).toContain('Visa ending 4242');
    cleanup();
    show(detail({ spots: { taken: 5, min: 8, max: 11, open: 6 } }), mine());
    expect(h1()).toBe("You're in, Noor. That makes 5. 3 more and it's on.");
  });

  it('at exactly the minimum: in your week, both days, and no number still needed', () => {
    show(detail({ spots: enough }), mine());
    expect(h1()).toBe("You're in, Noor.");
    expect(text()).toContain('Ski day at Sunshine is in your week.');
    expect(strip()).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2);
    expect(text()).toContain(t('joined.decisionEnough'));
    expect(text()).not.toContain('needed');
    // The card says who and where; what it costs is said once, in the money card.
    expect(text()).not.toContain(t('event.chargeNotice'));
  });

  it('a free plan under its minimum never says it needs people', () => {
    show(free({ spots: { taken: 2, min: 6, max: 12, open: 10 } }), null);
    expect(h1()).toBe("You're in, Noor.");
    expect(text()).not.toMatch(/it's on|needed|charged|Free until/);
  });

  it('beyond seven days: in your plans, with the date and no strip', () => {
    const later = S.plan('Campfire', '2027-05-29T19:00:00-06:00');
    show(free({ ...later, price: null, viewer: going }), null);
    expect(text()).toContain('Campfire is in your plans.');
    expect(strip()).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Saturday, May 29' })).toBeTruthy();
  });

  it('while a payment is checked, promises nothing about it', () => {
    show(detail({ spots: enough }), mine({ paymentState: 'hold_pending', paymentChecking: true }));
    expect(text()).toContain(t('pay.checking'));
    expect(text()).not.toMatch(/not charged|won't be charged|Nothing is charged|Free until/i);
  });

  it('gives no link to an invite-only plan, which would not open', () => {
    show(detail({ visibility: 'invite_link' }), mine(), { shareUrl: null });
    expect(screen.queryByRole('link', { name: t('event.shareWhatsApp') })).toBeNull();
    cleanup();
    show(free(), null, { shareUrl: null });
    expect(screen.queryByRole('button', { name: t('joined.share') })).toBeNull();
  });

  it('once it has started there is nothing to give up', () => {
    show(
      free({ startsAt: '2027-05-12T15:00:00Z', startsAtLocal: '2027-05-12T09:00:00-06:00' }),
      null,
    );
    expect(screen.queryByRole('button', { name: t('event.leave') })).toBeNull();
  });
});
