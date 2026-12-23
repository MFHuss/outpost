import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { decideMember, removeMember, setMemberRole } from '@/app/(app)/social-actions';
import { ActionButton } from '@/components/action-button';
import { PersonChip } from '@/components/person-chip';
import { currentMe, hasSession, serverApi } from '@/lib/api';
import { foundOrThrow } from '@/lib/found-or-throw';
import { getCommunity, isHostRole } from '../data';
import { PageTitle, SectionHeading, paperStyles } from '@/components/surfaces';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const c = await getCommunity(slug);
  return { title: c ? `${t('community.members')} · ${c.name}` : t('community.members') };
}

/** Screens 6.2 and 6.4: members (hosts, then friends, then everyone), and the host's tools. */
export default async function MembersPage({ params }: Props) {
  const { slug } = await params;
  if (!(await hasSession())) {
    redirect(`/auth/sign-in?next=${encodeURIComponent(`/c/${slug}/members`)}`);
  }
  const c = await getCommunity(slug);
  if (!c) notFound();

  const api = await serverApi();
  const [members, me] = await Promise.all([
    api.GET('/v1/communities/{slug}/members', { params: { path: { slug } } }),
    currentMe(),
  ]);
  // Same rule as the community page: only a 4xx says "not found".
  const list = foundOrThrow(members, 'the member list');
  if (!list) notFound();

  const myRole = c.viewer.role;
  const hosting = isHostRole(myRole);
  const owner = myRole === 'owner';
  const myUsername = me?.profile?.username;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <Link
          href={`/c/${c.slug}`}
          className="tap-link gap-1 self-start text-sm font-semibold text-accent-pressed hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {t('community.backTo', { name: c.name })}
        </Link>
        <PageTitle>{t('community.members')}</PageTitle>
        <p className="text-text-muted">{t('community.membersCount', { count: list.count })}</p>
      </header>

      {hosting && (
        <section className="flex flex-col gap-3" aria-labelledby="requests">
          <SectionHeading id="requests">{t('community.requests')}</SectionHeading>
          {list.pending.length === 0 ? (
            <p className="text-text-muted">{t('community.noRequests')}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {list.pending.map((p) => (
                <li
                  key={p.username}
                  className={paperStyles(
                    'paper',
                    'flex flex-wrap items-center justify-between gap-3 p-4',
                  )}
                >
                  <Link href={`/u/${p.username}`}>
                    <PersonChip
                      person={{ name: p.displayName, avatarUrl: p.avatarUrl ?? undefined }}
                    />
                  </Link>
                  <div className="flex flex-wrap gap-2">
                    <ActionButton action={decideMember} args={[c.slug, p.username, true]}>
                      {t('community.approve')}
                    </ActionButton>
                    <ActionButton
                      action={decideMember}
                      args={[c.slug, p.username, false]}
                      tone="secondary"
                    >
                      {t('community.decline')}
                    </ActionButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {hosting && list.declined.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="declined">
          <SectionHeading id="declined">{t('community.declinedRequests')}</SectionHeading>
          <p className="text-sm text-text-muted">{t('community.declinedRequestsHelp')}</p>
          <ul className="flex flex-col gap-3">
            {list.declined.map((p) => (
              <li
                key={p.username}
                className={paperStyles(
                  'paper',
                  'flex flex-wrap items-center justify-between gap-3 p-4',
                )}
              >
                <PersonChip person={{ name: p.displayName, avatarUrl: p.avatarUrl ?? undefined }} />
                <ActionButton
                  action={decideMember}
                  args={[c.slug, p.username, true]}
                  tone="secondary"
                >
                  {t('community.approve')}
                </ActionButton>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="everyone">
        <h2 id="everyone" className={hosting ? 'text-xl font-bold text-text' : 'sr-only'}>
          {t('community.members')}
        </h2>
        {!list.visible ? (
          <p className="text-text-muted">
            {c.memberListVisibility === 'hidden'
              ? t('community.hiddenList')
              : t('community.membersOnlyList')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {list.members.map((m) => {
              const self = m.person.username === myUsername;
              // Owners change roles; hosts remove members; only owners remove hosts; nobody removes an owner.
              const canChangeRole = owner && !self && m.role !== 'owner';
              const canRemove =
                hosting && !self && (m.role === 'member' || (m.role === 'host' && owner));
              const detail =
                m.role === 'owner'
                  ? t('community.roleOwner')
                  : m.role === 'host'
                    ? t('community.roleHost')
                    : m.friend
                      ? t('community.friend')
                      : undefined;
              return (
                <li
                  key={m.person.username}
                  className={paperStyles(
                    'paper',
                    'flex flex-wrap items-center justify-between gap-3 p-3',
                  )}
                >
                  <Link href={`/u/${m.person.username}`}>
                    <PersonChip
                      person={{
                        name: m.person.displayName,
                        avatarUrl: m.person.avatarUrl ?? undefined,
                      }}
                      detail={detail}
                    />
                  </Link>
                  {(canChangeRole || canRemove) && (
                    <div className="flex flex-wrap items-start gap-2">
                      {canChangeRole && (
                        <ActionButton
                          action={setMemberRole}
                          args={[c.slug, m.person.username, m.role === 'host' ? 'member' : 'host']}
                          tone="secondary"
                        >
                          {m.role === 'host' ? t('community.removeHost') : t('community.makeHost')}
                        </ActionButton>
                      )}
                      {canRemove && (
                        <ActionButton
                          action={removeMember}
                          args={[c.slug, m.person.username]}
                          tone="quiet"
                          confirm={t('community.removeConfirm', { name: m.person.displayName })}
                          confirmLabel={t('community.removeMember')}
                          cancelLabel={t('report.cancel')}
                        >
                          {t('community.removeMember')}
                        </ActionButton>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
