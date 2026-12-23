import Link from 'next/link';
import { t } from '@outpost/i18n';
import { chipStyles } from '@/components/chip-styles';
import { LinkButton } from '@/components/link-button';
import { PlanDays } from '@/components/plan-list';
import { serverApi } from '@/lib/api';
import { listOrLeave } from '@/lib/found-or-throw';
import { redirectIfSuspended } from '@/lib/suspended';
import { EmptyNote, PageTitle } from '@/components/surfaces';

export const metadata = { title: t('plans.title') };

const TABS = ['going', 'hosting', 'past'] as const;
type Tab = (typeof TABS)[number];

/** Screen 8.1. */
export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab: raw } = await searchParams;
  const tab: Tab = TABS.find((x) => x === raw) ?? 'going';
  const api = await serverApi();
  const answer = await api.GET('/v1/me/plans', { params: { query: { tab } } });
  redirectIfSuspended(answer.error);
  // Signed out, partway through sign-up or suspended: sent there. Only our failure throws.
  const events = listOrLeave(answer, 'your plans', `/plans?tab=${tab}`);
  const empty =
    tab === 'going'
      ? t('plans.empty')
      : tab === 'hosting'
        ? t('plans.emptyHosting')
        : t('plans.emptyPast');

  return (
    <div className="@container flex flex-col gap-6">
      <PageTitle>{t('plans.title')}</PageTitle>
      <nav aria-label={t('plans.title')} className="flex flex-wrap gap-2">
        {TABS.map((x) => (
          <Link
            key={x}
            href={`/plans?tab=${x}`}
            aria-current={x === tab ? 'page' : undefined}
            className={chipStyles(x === tab)}
          >
            {t(`plans.${x}`)}
          </Link>
        ))}
      </nav>
      {events.length === 0 ? (
        <div className="flex flex-col items-start gap-4">
          <EmptyNote>{empty}</EmptyNote>
          <LinkButton href={tab === 'hosting' ? '/create' : '/explore'} tone="secondary">
            {tab === 'hosting' ? t('create.title') : t('home.explore')}
          </LinkButton>
        </div>
      ) : (
        <PlanDays events={events} dayHeading="h2" />
      )}
    </div>
  );
}
