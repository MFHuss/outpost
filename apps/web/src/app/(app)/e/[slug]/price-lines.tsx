import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { shortDateTime } from '@/lib/format';
import { money } from '@/lib/money';

type Price = Schemas['PriceDto'];

/**
 * The price block on the commit sheet (4.2): one all-in price, nothing added later. Before
 * go/no-go it says nothing is charged unless the event happens. On a confirmed event joining
 * charges the card straight away, so it says that instead, with the refund policy from here.
 */
export function PriceLines({
  price,
  amountCents,
  feePaid,
  chargesNow,
  waitlist,
  minSpots,
}: {
  price: Price;
  /** What joining charges now (the API's joinPriceCents). */
  amountCents: number;
  /** The Outpost fee was paid on an earlier try, so only the host's price is charged. */
  feePaid: boolean;
  /** The event is confirmed: the card is charged as soon as a spot is taken. */
  chargesNow: boolean;
  /** The event is full: the button joins the waitlist, and nothing is charged until an offer is taken. */
  waitlist: boolean;
  minSpots: number;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="font-heading text-2xl font-bold text-text">
        {t('pay.allIn', { amount: money(amountCents, price.currency) })}
      </p>
      <p className="text-sm text-text-muted">
        {feePaid
          ? t('pay.feePaidEarlier', { price: money(price.priceCents, price.currency) })
          : t('pay.breakdown', {
              price: money(price.priceCents, price.currency),
              fee: money(price.serviceFeeCents, price.currency),
            })}
      </p>
      {chargesNow ? (
        <p className="text-sm font-semibold text-text">
          {t(waitlist ? 'pay.waitlistChargeLater' : 'pay.chargedNow', {
            amount: money(amountCents, price.currency),
          })}
        </p>
      ) : (
        <>
          <p className="text-sm font-semibold text-text">{t('pay.noChargeUnless')}</p>
          {price.goNoGoAt && (
            <p className="text-sm text-text-muted">
              {t('pay.happensIf', { min: minSpots, when: shortDateTime(price.goNoGoAt) })}
            </p>
          )}
        </>
      )}
      <p className="text-sm text-text-muted">
        {t('pay.policyLabel')}: {tDynamic(`pay.policy_${price.refundPolicy}`)}
      </p>
      {chargesNow && !feePaid && (
        <p className="text-sm text-text-muted">{t('pay.feeNotRefunded')}</p>
      )}
    </div>
  );
}
