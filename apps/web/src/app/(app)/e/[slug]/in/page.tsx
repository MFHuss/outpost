import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { confirmsJoin } from '@outpost/validation';
import { currentMe } from '@/lib/api';
import { env } from '@/lib/env';
import { isEventSlug } from '@/lib/filename';
import { getEvent, getInviteOptions, getPaidState } from '../data';
import { Joined } from './joined';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const event = isEventSlug(slug) ? await getEvent(slug) : null;
  // The plan's title: the page title is announced too, and "You're in" is the heading's to say.
  return { title: event?.title ?? t('brand.name'), robots: { index: false } };
}

/**
 * Screen 4.5: the moment after joining. Nothing in the address says so: the page asks the API who
 * is looking, each time. Someone who isn't going, or still has something to do about their card,
 * goes to the event page, which has every other state.
 */
export default async function JoinedPage({ params }: Props) {
  const { slug } = await params;
  if (!isEventSlug(slug)) notFound();
  const [event, me] = await Promise.all([getEvent(slug), currentMe()]);
  const eventPage = `/e/${slug}`;
  if (!event || !me?.profile) redirect(eventPage);

  const now = new Date();
  const paid = event.price ? await getPaidState(event.id) : null;
  const money = paid && typeof paid === 'object' ? paid : null;
  if (!confirmsJoin(event, money?.mine ?? null, now)) redirect(eventPage);

  const inviteOnly = event.visibility === 'invite_link';
  const canInvite = inviteOnly && event.guestsCanInvite && new Date(event.startsAt) > now;
  const card = money?.cards.find((c) => c.id === money.mine.paymentMethodId);

  return (
    <Joined
      event={event}
      name={me.profile.displayName}
      paid={
        money && {
          mine: money.mine,
          provider: money.provider,
          card: card && { brand: card.brand, last4: card.last4 },
        }
      }
      shareUrl={inviteOnly ? null : new URL(eventPage, env().APP_URL).toString()}
      invite={canInvite ? await getInviteOptions(event.id) : null}
      now={now}
    />
  );
}
