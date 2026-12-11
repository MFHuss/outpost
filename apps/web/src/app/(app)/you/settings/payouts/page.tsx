import Link from 'next/link';
import { redirect } from 'next/navigation';
import { t, tDynamic } from '@outpost/i18n';
import { ActionButton } from '@/components/action-button';
import { EmptyNote, PageTitle, Paper, SectionHeading } from '@/components/board';
import { currentMe, serverApi } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { money } from '@/lib/money';
import {
  fakeCompleteOnboarding,
  refreshPayoutAccount,
  startPayoutOnboarding,
} from '../../../pay-actions';

export const metadata = { title: t('pay.payoutsTitle') };

const STATUS_TONE = {
  pending: 'bg-surface-muted text-text',
  paid: 'bg-success-surface text-success',
  failed: 'bg-danger-surface text-danger',
  reversed: 'bg-surface-muted text-text-muted',
} as const;

/** Screen 9.6: Stripe Connect onboarding and status, and payout history. */
export default async function PayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ return?: string; refresh?: string; fake_onboarding?: string }>;
}) {
  const me = await currentMe();
  if (!me?.profile) redirect('/onboarding');
  const params = await searchParams;
  const api = await serverApi();
  const { data: config } = await api.GET('/v1/payments/config');
  if (!config?.enabled) {
    return (
      <div className="flex flex-col gap-6">
        <PageTitle>{t('pay.payoutsTitle')}</PageTitle>
        <EmptyNote>{t('pay.paymentsOff')}</EmptyNote>
      </div>
    );
  }
  // Back from Stripe's hosted onboarding: read the account again rather than wait for the webhook.
  if (params.return) await api.POST('/v1/me/payout-account/refresh');
  const [{ data: account }, { data: payouts }] = await Promise.all([
    api.GET('/v1/me/payout-account'),
    api.GET('/v1/me/payouts'),
  ]);
  const status = account?.status ?? 'none';
  const fake = config.provider === 'fake';

  return (
    <div className="flex flex-col gap-6">
      <PageTitle>{t('pay.payoutsTitle')}</PageTitle>

      <Paper className="flex flex-col gap-4 p-5">
        {status === 'active' ? (
          <>
            <p className="font-body text-lg font-bold text-success">{t('pay.payoutsActive')}</p>
            <p className="text-sm text-text-muted">
              {account?.trusted
                ? t('pay.payoutsTrusted', {
                    share: Math.round(account.early.shareBps / 100),
                    cap: money(account.early.capCents),
                  })
                : t('pay.payoutsNotTrusted', { min: account?.early.minEvents ?? 3 })}
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-text">
              {status === 'none' ? t('pay.payoutsNone') : t('pay.payoutsRestricted')}
            </p>
            <div className="flex flex-wrap gap-2">
              {fake && params.fake_onboarding ? (
                <ActionButton action={fakeCompleteOnboarding} args={[]}>
                  {t('pay.payoutsFinishTest')}
                </ActionButton>
              ) : (
                <ActionButton action={startPayoutOnboarding} args={[]}>
                  {status === 'none' ? t('pay.payoutsStart') : t('pay.payoutsContinue')}
                </ActionButton>
              )}
              {status !== 'none' && (
                <ActionButton action={refreshPayoutAccount} args={[]} tone="quiet">
                  {t('pay.checkAgain')}
                </ActionButton>
              )}
            </div>
          </>
        )}
      </Paper>

      <section className="flex flex-col gap-3">
        <SectionHeading>{t('pay.payoutsHistory')}</SectionHeading>
        {!payouts?.length ? (
          <EmptyNote>{t('pay.payoutsHistoryEmpty')}</EmptyNote>
        ) : (
          <Paper as="ul" className="flex flex-col divide-y divide-border px-5 py-2">
            {payouts.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="flex flex-col">
                  <Link
                    href={`/e/${p.event.slug}`}
                    className="font-semibold text-text underline-offset-4 hover:underline"
                  >
                    {p.event.title}
                  </Link>
                  <span className="text-sm text-text-muted">
                    {tDynamic(`pay.payoutPart_${p.part}`)} · {shortDateTime(p.createdAt)}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-body font-bold text-text">
                    {money(p.amountCents - p.reversedCents, p.currency)}
                  </span>
                  <span
                    className={`rounded-sm px-2 py-0.5 text-sm font-semibold ${STATUS_TONE[p.status]}`}
                  >
                    {tDynamic(`pay.payoutStatus_${p.status}`)}
                  </span>
                </span>
              </li>
            ))}
          </Paper>
        )}
      </section>
    </div>
  );
}
