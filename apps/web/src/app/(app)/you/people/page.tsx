import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { ActionButton } from '@/components/action-button';
import { LinkButton } from '@/components/link-button';
import { currentMe, serverApi } from '@/lib/api';
import { savePerson } from '../../social-actions';
import { PeopleList, PersonRow } from '../person-row';

export const metadata = { title: t('people.title') };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-lg bg-surface p-5 shadow-card">
      <h2 className="text-xl font-bold text-text">{title}</h2>
      {children}
    </section>
  );
}

/** Screen 7.3: friends, people you saved, people who saved you. Blocked people live in settings (9.7). */
export default async function PeoplePage() {
  const me = await currentMe();
  if (!me) redirect('/onboarding');
  const api = await serverApi();
  const { data } = await api.GET('/v1/me/people');
  if (!data) throw new Error('Could not load your people');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold text-text">{t('people.title')}</h1>
        <LinkButton href="/you/crews" tone="secondary">
          {t('crews.title')}
        </LinkButton>
      </div>

      <Section title={t('people.friendsTab')}>
        {data.friends.length === 0 ? (
          <p className="text-text-muted">{t('people.noFriends')}</p>
        ) : (
          <PeopleList>
            {data.friends.map((p) => (
              <PersonRow key={p.username} person={p} />
            ))}
          </PeopleList>
        )}
      </Section>

      <Section title={t('people.savedYouTab')}>
        {data.savedMe.length === 0 ? (
          <p className="text-text-muted">{t('people.noSavedYou')}</p>
        ) : (
          <PeopleList>
            {data.savedMe.map((p) => (
              <PersonRow key={p.username} person={p}>
                <ActionButton action={savePerson} args={[p.username]}>
                  {t('people.saveBack')}
                </ActionButton>
              </PersonRow>
            ))}
          </PeopleList>
        )}
      </Section>

      <Section title={t('people.metAtTab')}>
        {data.metAt.length === 0 ? (
          <p className="text-text-muted">{t('people.noMetAt')}</p>
        ) : (
          <PeopleList>
            {data.metAt.map((m) => (
              <PersonRow
                key={m.person.username}
                person={m.person}
                detail={m.eventTitle ? t('people.metAt', { title: m.eventTitle }) : undefined}
              />
            ))}
          </PeopleList>
        )}
      </Section>
    </div>
  );
}
