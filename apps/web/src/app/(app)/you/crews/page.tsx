import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { AvatarStack } from '@/components/person-chip';
import { currentMe, serverApi } from '@/lib/api';
import { listOrLeave } from '@/lib/found-or-throw';
import { CreateCrewForm } from './create-crew-form';
import { PeopleHub } from '../people/people-hub';
import { EmptyNote, PageTitle, Paper, SectionHeading, paperStyles } from '@/components/surfaces';

export const metadata = { title: t('crews.title') };

/** Screen 7.4: private groups of friends. Only the owner sees them. */
export default async function CrewsPage() {
  const me = await currentMe();
  if (!me) redirect('/onboarding');
  const api = await serverApi();
  const crews = listOrLeave(await api.GET('/v1/me/crews'), 'your crews', '/you/crews');

  return (
    <div className="flex flex-col gap-6">
      <PeopleHub current="crews" />
      <div className="flex flex-col gap-2">
        <PageTitle>{t('crews.title')}</PageTitle>
        <p className="text-text-muted">{t('crews.body')}</p>
      </div>

      {crews.length === 0 ? (
        <EmptyNote>{t('crews.empty')}</EmptyNote>
      ) : (
        <ul className="flex flex-col gap-3">
          {crews.map((c) => (
            <li key={c.id}>
              <Link
                href={`/you/crews/${c.id}`}
                className={paperStyles(
                  'paper',
                  'flex items-center justify-between gap-3 p-4 hover:border-border-strong focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
                )}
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

      <Paper as="section" className="flex flex-col gap-3 p-5">
        <SectionHeading>{t('crews.new')}</SectionHeading>
        <CreateCrewForm />
      </Paper>
    </div>
  );
}
