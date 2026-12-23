import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { currentMe, serverApi } from '@/lib/api';
import { listOrLeave } from '@/lib/found-or-throw';
import { YourWeek } from './your-week';

export const metadata = { title: t('nav.home') };

/** Communities offered to a new person. */
const FIRST_COMMUNITIES = 3;

/** Screen 2.1, "Your week" (ADR 0062). Your own plans and your people's, by day, and it ends. */
export default async function HomePage() {
  const api = await serverApi();
  const [answer, me] = await Promise.all([api.GET('/v1/home'), currentMe()]);
  // A failure on our side is an error page, never "Nothing on".
  const home = listOrLeave(answer, 'home', '/home');
  if (!me) redirect('/onboarding');

  // Without them the page still offers the way to all communities.
  const communities = home.newHere ? ((await api.GET('/v1/communities')).data ?? []) : [];

  return (
    <YourWeek
      home={home}
      communities={communities.filter((c) => c.viewer.role === 'none').slice(0, FIRST_COMMUNITIES)}
      now={new Date()}
    />
  );
}
