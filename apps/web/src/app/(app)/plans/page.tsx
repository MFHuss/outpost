import Link from 'next/link';
import { t } from '@outpost/i18n';
import { EventList } from '@/components/event-summary-card';
import { LinkButton } from '@/components/link-button';
import { serverApi } from '@/lib/api';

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
  const { data } = await api.GET('/v1/me/plans', { params: { query: { tab } } });
  const events = data ?? [];
  const empty =
    tab === 'going'
      ? t('plans.empty')
      : tab === 'hosting'
        ? t('plans.emptyHosting')
        : t('plans.emptyPast');

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold text-text">{t('plans.title')}</h1>
      <nav aria-label={t('plans.title')} className="flex gap-1 rounded-pill bg-surface-muted p-1">
        {TABS.map((x) => (
          <Link
            key={x}
            href={`/plans?tab=${x}`}
            aria-current={x === tab ? 'page' : undefined}
            className={`flex min-h-10 flex-1 items-center justify-center rounded-pill text-sm font-semibold ${
              x === tab ? 'bg-surface text-text shadow-card' : 'text-text-muted'
            }`}
          >
            {t(`plans.${x}`)}
          </Link>
        ))}
      </nav>
      {events.length === 0 ? (
        <div className="flex flex-col items-start gap-4 rounded-lg bg-surface p-6 shadow-card">
          <p className="text-text-muted">{empty}</p>
          <LinkButton href={tab === 'hosting' ? '/create' : '/explore'} tone="secondary">
            {tab === 'hosting' ? t('create.title') : t('home.explore')}
          </LinkButton>
        </div>
      ) : (
        <EventList events={events} />
      )}
    </div>
  );
}
