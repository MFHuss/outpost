import Link from 'next/link';
import { t } from '@outpost/i18n';
import { EventBoard } from '@/components/event-summary-card';
import { LinkButton } from '@/components/link-button';
import { serverApi } from '@/lib/api';
import { listOrLeave } from '@/lib/found-or-throw';
import { redirectIfSuspended } from '@/lib/suspended';
import { PageTitle } from '@/components/board';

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
    <div className="flex flex-col gap-6">
      <PageTitle>{t('plans.title')}</PageTitle>
      {/* Index tabs along the top of the list: the chosen one is paper, joined to the rule. */}
      <nav
        aria-label={t('plans.title')}
        className="flex gap-1.5 border-b-2 border-border-strong px-1"
      >
        {TABS.map((x) => (
          <Link
            key={x}
            href={`/plans?tab=${x}`}
            aria-current={x === tab ? 'page' : undefined}
            className={`-mb-0.5 flex min-h-11 flex-1 items-center justify-center rounded-t-md border-2 text-sm font-bold ${
              x === tab
                ? 'border-border-strong border-b-surface bg-surface text-text'
                : 'border-transparent bg-surface-muted text-text-muted hover:text-text'
            }`}
          >
            {t(`plans.${x}`)}
          </Link>
        ))}
      </nav>
      {events.length === 0 ? (
        <div className="flex flex-col items-start gap-4 rounded-hand bg-surface p-6 shadow-card">
          <p className="text-text-muted">{empty}</p>
          <LinkButton href={tab === 'hosting' ? '/create' : '/explore'} tone="secondary">
            {tab === 'hosting' ? t('create.title') : t('home.explore')}
          </LinkButton>
        </div>
      ) : (
        <EventBoard events={events} dayHeading="h2" />
      )}
    </div>
  );
}
