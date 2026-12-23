import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CrownSimple,
  GearSix,
  MapPin,
  Medal,
  Megaphone,
  UsersThree,
  WhatsappLogo,
} from '@phosphor-icons/react/dist/ssr';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { shareWeekText, whatsAppShareUrl } from '@outpost/validation';
import { ActionButton } from '@/components/action-button';
import { buttonStyles } from '@/components/button-styles';
import { EventList } from '@/components/event-summary-card';
import { LinkButton } from '@/components/link-button';
import { AvatarStack, PersonChip } from '@/components/person-chip';
import { ReportButton } from '@/components/report-button';
import { ChatLinkButton } from '@/components/chat-link';
import { ShareButtons } from '@/components/share-buttons';
import { deleteAnnouncement } from '@/app/(app)/social-actions';
import { hasSession, serverApi } from '@/lib/api';
import { env } from '@/lib/env';
import { eventDay, eventTimes, shortDateTime } from '@/lib/format';
import { safeExternalHref } from '@/lib/safe-href';
import { CommunityList, friendsLine } from '../community-card';
import { AnnouncementForm } from './announcement-form';
import { getCommunity, isHostRole } from './data';
import { Membership } from './membership';
import { PageTitle, Polaroid, SectionHeading } from '@/components/board';
import { chipStyles } from '@/components/chip-styles';

type Props = { params: Promise<{ slug: string }> };

const excerpt = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const c = await getCommunity(slug);
  if (!c) return { title: t('brand.name') };
  const description = excerpt(
    c.description || t('community.membersCount', { count: c.memberCount }),
  );
  return {
    title: c.name,
    description,
    openGraph: {
      title: c.name,
      description,
      type: 'website',
      ...(c.coverUrl && { images: [{ url: c.coverUrl }] }),
    },
  };
}

const person = (p: Schemas['PersonDto']) => ({
  name: p.displayName,
  avatarUrl: p.avatarUrl ?? undefined,
});

function People({ people }: { people: Schemas['PersonDto'][] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {people.map((p) => (
        <li key={p.username}>
          <Link
            href={`/u/${p.username}`}
            className="inline-flex rounded-pill outline-none focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-info"
          >
            <PersonChip person={person(p)} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Screens 6.1 and 11.4: the community page, signed in or not (shared links work without an account). */
export default async function CommunityPage({ params }: Props) {
  const { slug } = await params;
  const [c, signedIn] = await Promise.all([getCommunity(slug), hasSession()]);
  if (!c) notFound();

  const api = await serverApi();
  const { data: related } = await api.GET('/v1/communities/{slug}/related', {
    params: { path: { slug } },
  });

  const role = c.viewer.role;
  const hosting = isHostRole(role);
  const member = role === 'member' || hosting;
  const active = c.status === 'active';
  const friends = friendsLine(c.friendsInIt);
  // Hidden lists are for hosts only; "members" lists are for members.
  const listVisible =
    c.memberListVisibility === 'public' ||
    hosting ||
    (c.memberListVisibility === 'members' && member);
  const pageUrl = new URL(`/c/${c.slug}`, env().APP_URL).toString();
  const chatHref = safeExternalHref(c.chatLink);
  // "Share this week" (phase 1 spec, section 5): the next three events, one line each.
  const weekText = shareWeekText(
    t('community.shareWeekHeading', { name: c.name }),
    c.upcoming.map((e) =>
      t('community.shareWeekLine', {
        title: e.title,
        when: `${eventDay(e.startsAtLocal, e.timezone)}, ${eventTimes(e.startsAtLocal, e.endsAtLocal, e.timezone)}`,
        count: e.spots.taken,
        url: new URL(`/e/${e.slug}`, env().APP_URL).toString(),
      }),
    ),
  );
  const shareWeekHref = weekText ? whatsAppShareUrl(weekText, pageUrl) : null;

  return (
    <article className="flex flex-col gap-8">
      {!active && (
        <p
          role="status"
          className="rounded-hand bg-surface-muted px-4 py-3 shadow-card font-semibold text-text"
        >
          {t('community.archived')}
        </p>
      )}

      <header className="flex flex-col gap-4">
        {c.coverUrl && (
          // A photo, so it is pinned up as a polaroid (ADR 0028).
          <Polaroid src={c.coverUrl} pinKey={`/c/${c.slug}`} className="mx-2 mt-2" />
        )}
        <div className="flex flex-col gap-2">
          <PageTitle>{c.name}</PageTitle>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base text-text-muted">
            <span className="inline-flex items-center gap-1">
              <UsersThree aria-hidden className="size-5" />
              {t('community.membersCount', { count: c.memberCount })}
            </span>
            {c.neighbourhood && (
              <span className="inline-flex items-center gap-1">
                <MapPin aria-hidden className="size-5" />
                {c.neighbourhood}
              </span>
            )}
          </p>
          {friends && (
            <p className="flex items-center gap-2 text-sm text-text">
              <AvatarStack people={c.friendsInIt.map(person)} />
              {friends}
            </p>
          )}
        </div>
      </header>

      {active && (
        <div className="flex flex-col gap-3">
          {!signedIn ? (
            <LinkButton
              href={`/auth/sign-in?next=${encodeURIComponent(`/c/${c.slug}`)}`}
              size="lg"
              className="self-start"
              prefetch={false}
            >
              {t('community.signInToFollow')}
            </LinkButton>
          ) : hosting ? (
            <div className="flex flex-col gap-3 rounded-hand bg-note p-5 shadow-card">
              <p className="flex items-center gap-2 text-lg font-bold text-accent-pressed">
                <CrownSimple aria-hidden weight="fill" className="size-5" />
                {t('community.youHost')}
              </p>
              {c.pendingRequests > 0 && (
                <p className="text-sm font-semibold text-text">
                  {t('community.pendingRequests', { count: c.pendingRequests })}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <LinkButton href={`/c/${c.slug}/members`}>
                  {t('community.manageMembers')}
                </LinkButton>
                <LinkButton href={`/c/${c.slug}/edit`} tone="secondary">
                  <GearSix aria-hidden className="size-5" />
                  {t('community.edit')}
                </LinkButton>
              </div>
            </div>
          ) : (
            <Membership
              slug={c.slug}
              name={c.name}
              joinPolicy={c.joinPolicy}
              role={role === 'member' || role === 'pending' ? role : 'none'}
              privateFollow={c.viewer.privateFollow}
              askAgainFrom={c.viewer.askAgainFrom}
            />
          )}
        </div>
      )}

      {c.description && (
        <section className="flex flex-col gap-2">
          <h2 className="sr-only">{t('event.about')}</h2>
          <p className="text-base whitespace-pre-line text-text">{c.description}</p>
        </section>
      )}

      {c.tags.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t('event.tags')}>
          {c.tags.map((tag) => (
            <li key={tag.id}>
              <Link href={`/explore?tag=${tag.slug}`} className={chipStyles(false)}>
                {tag.label}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {/* Members only (the API); the same notice and label as the event link (ADR 0047). */}
      {chatHref && <ChatLinkButton link={chatHref} host={hosting} />}

      <section className="flex flex-col gap-4" aria-labelledby="upcoming">
        <SectionHeading id="upcoming">{t('community.upcoming')}</SectionHeading>
        {c.upcoming.length ? (
          <EventList events={c.upcoming} />
        ) : (
          <p className="text-text-muted">{t('community.noUpcoming')}</p>
        )}
        {hosting && active && (
          <LinkButton href={`/create?community=${c.id}`} tone="secondary" className="self-start">
            {t('nav.create')}
          </LinkButton>
        )}
      </section>

      {(c.announcements.length > 0 || (hosting && active)) && (
        <section className="flex flex-col gap-4" aria-labelledby="announcements">
          <SectionHeading id="announcements" icon={<Megaphone aria-hidden className="size-6" />}>
            {t('community.announcements')}
          </SectionHeading>
          {hosting && active && (
            <div className="rounded-hand bg-surface p-5 shadow-card">
              <AnnouncementForm slug={c.slug} />
            </div>
          )}
          {c.announcements.length === 0 ? (
            <p className="text-text-muted">{t('community.noAnnouncements')}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {c.announcements.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-col gap-2 rounded-hand bg-surface p-5 shadow-card"
                >
                  <p className="text-base whitespace-pre-line text-text">{a.body}</p>
                  <p className="text-sm text-text-muted">
                    {t('community.postedBy', {
                      name: a.author.displayName,
                      when: shortDateTime(a.createdAt),
                    })}
                  </p>
                  {hosting ? (
                    <ActionButton
                      action={deleteAnnouncement}
                      args={[c.slug, a.id]}
                      tone="quiet"
                      className="self-start px-0"
                      confirm={t('community.deleteConfirm')}
                      confirmLabel={t('community.deletePost')}
                      cancelLabel={t('report.cancel')}
                    >
                      {t('community.deletePost')}
                    </ActionButton>
                  ) : (
                    signedIn && (
                      <ReportButton
                        targetType="announcement"
                        targetId={a.id}
                        label={t('community.reportAnnouncement')}
                      />
                    )
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {c.hosts.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="hosts">
          <SectionHeading id="hosts">{t('community.hosts')}</SectionHeading>
          <People people={c.hosts} />
        </section>
      )}

      {c.regulars.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="regulars">
          <SectionHeading id="regulars" icon={<Medal aria-hidden className="size-6" />}>
            {t('community.regulars')}
          </SectionHeading>
          <p className="text-sm text-text-muted">{t('community.regularsHelp')}</p>
          <People people={c.regulars} />
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="members">
        <SectionHeading id="members">{t('community.members')}</SectionHeading>
        {listVisible ? (
          <LinkButton href={`/c/${c.slug}/members`} tone="secondary" className="self-start">
            {t('community.viewMembers')}
          </LinkButton>
        ) : (
          <p className="text-text-muted">
            {c.memberListVisibility === 'hidden'
              ? t('community.hiddenList')
              : t('community.membersOnlyList')}
          </p>
        )}
      </section>

      {related && related.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="related">
          <SectionHeading id="related">{t('community.related')}</SectionHeading>
          <CommunityList communities={related} />
        </section>
      )}

      {active && (
        <section className="flex flex-col gap-3">
          <SectionHeading>{t('event.share')}</SectionHeading>
          <ShareButtons url={pageUrl} title={c.name} />
          {hosting && shareWeekHref && (
            <a
              href={shareWeekHref}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonStyles({
                tone: 'secondary',
                className:
                  'self-start focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
              })}
            >
              <WhatsappLogo aria-hidden className="size-5" />
              {t('community.shareWeek')}
            </a>
          )}
        </section>
      )}

      {signedIn && !hosting && (
        <ReportButton targetType="community" targetId={c.id} label={t('community.report')} />
      )}
    </article>
  );
}
