import { t } from '@outpost/i18n';
import { serverApi } from '@/lib/api';
import { createEvent } from './actions';
import { EventForm } from './event-form';

export const metadata = { title: t('create.title') };

/** Screens 5.1 to 5.6 on one page: most events take a minute to set up. */
export default async function CreatePage() {
  const api = await serverApi();
  const [{ data: tags }, { data: hosting }] = await Promise.all([
    api.GET('/v1/tags'),
    api.GET('/v1/communities/hosting'),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold text-text">{t('create.title')}</h1>
      <EventForm
        mode="create"
        tags={tags ?? []}
        communities={(hosting ?? []).map((c) => ({ id: c.id, name: c.name }))}
        action={createEvent.bind(null, 'draft')}
        publishAction={createEvent.bind(null, 'publish')}
        initial={{
          title: '',
          description: '',
          tagIds: [],
          date: '',
          time: '18:30',
          durationMinutes: 120,
          repeat: 'none',
          venue: null,
          privateMode: false,
          privateAddress: '',
          area: null,
          minSpots: 4,
          maxSpots: 12,
          visibility: 'open',
          locationReveal: 'public',
          cover: null,
          communityId: '',
          guestsCanInvite: true,
        }}
      />
    </div>
  );
}
