import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { AvatarStack } from '@/components/person-chip';
import { currentMe, serverApi } from '@/lib/api';
import { listOrThrow } from '@/lib/found-or-throw';
import { CreateCrewForm } from './create-crew-form';
import { PageTitle, SectionHeading } from '@/components/board';

export const metadata = { title: t('crews.title') };

/** Screen 7.4: private groups of friends. Only the owner sees them. */
export default async function CrewsPage() {
  const me = await currentMe();
  if (!me) redirect('/onboarding');
  const api = await serverApi();
  const { data } = await api.GET('/v1/me/crews');
  const crews = listOrThrow(data, 'your crews');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageTitle>{t('crews.title')}</PageTitle>
        <p className="text-text-muted">{t('crews.body')}</p>
      </div>

      {crews.length === 0 ? (
        <p className="rounded-hand bg-surface p-5 text-text-muted shadow-card">
          {t('crews.empty')}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {crews.map((c) => (
            <li key={c.id}>
              <Link
                href={`/you/crews/${c.id}`}
                className="flex items-center justify-between gap-3 rounded-hand bg-surface p-4 shadow-card outline-none hover:bg-surface-muted focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-info"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-lg font-semibold text-text">{c.name}</span>
                  <span className="flex items-center gap-2 text-sm text-text-muted">
                    {c.members.length > 0 && (
                      <AvatarStack
                        people={c.members.map((m) => ({
                          name: m.displayName,
                          avatarUrl: m.avatarUrl ?? undefined,
                        }))}
                      />
                    )}
                    {t('crews.members', { count: c.members.length })}
                  </span>
                </span>
                <CaretRight aria-hidden className="size-5 shrink-0 text-text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}

      <section className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card">
        <SectionHeading>{t('crews.new')}</SectionHeading>
        <CreateCrewForm />
      </section>
    </div>
  );
}
