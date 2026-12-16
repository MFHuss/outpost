import { t } from '@outpost/i18n';
import { serverApi, viewerKind } from '@/lib/api';
import { redirectIfSuspended } from '@/lib/suspended';
import { FinishSetupFirst } from '../finish-setup-first';
import { paymentsSetup } from '@/lib/payments';
import { createEvent } from './actions';
import { EventForm } from './event-form';
import { preselectedCommunity } from './preselect';
import { PageTitle } from '@/components/board';

export const metadata = { title: t('create.title') };

/** Screens 5.1 to 5.6 on one page: most events take a minute to set up. */
export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ community?: string }>;
}) {
  const { community } = await searchParams;
  if ((await viewerKind()) === 'settingUp') {
    return (
      <div className="flex flex-col gap-6">
        <PageTitle>{t('create.title')}</PageTitle>
        <FinishSetupFirst back={{ to: '/create', community }} />
      </div>
    );
  }
  const api = await serverApi();
  const [{ data: tags }, { data: hosting, error: hostingError }, payments] = await Promise.all([
    api.GET('/v1/tags'),
    api.GET('/v1/communities/hosting'),
    paymentsSetup(api),
  ]);
  redirectIfSuspended(hostingError);
  const communities = (hosting ?? []).map((c) => ({ id: c.id, name: c.name }));
  return (
    <div className="flex flex-col gap-6">
      <PageTitle>{t('create.title')}</PageTitle>
      <EventForm
        mode="create"
        tags={tags ?? []}
        communities={communities}
        payments={payments}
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
          communityId: preselectedCommunity(community, communities),
          guestsCanInvite: true,
          price: '',
          refundPolicy: 'full_until_48h',
          goNoGoHoursBefore: 48,
        }}
      />
    </div>
  );
}
