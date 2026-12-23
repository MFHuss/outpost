import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  CheckCircle,
  CrownSimple,
  Hourglass,
  MapPin,
  Medal,
  Megaphone,
  ShareNetwork,
  UsersThree,
} from 'phosphor-react-native';
import { useState } from 'react';
import { Linking, Pressable, Share, StyleSheet, View } from 'react-native';
import { ChatLinkButton, MessagingShareButtons } from '@/components/chat-link';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { ANNOUNCEMENT_MAX } from '@outpost/validation';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { Checkbox } from '@/components/checkbox';
import { Tag } from '@/components/chip';
import { CommunityList } from '@/components/community-card';
import { ConfirmButton } from '@/components/confirm-button';
import { CommunityRecaps } from '@/components/recap-card';
import { EventList } from '@/components/event-card';
import { ErrorNotice } from '@/components/notice';
import { PersonChip } from '@/components/avatar';
import { ReportButton } from '@/components/report-button';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { ApiRequestError } from '@/lib/api';
import { config } from '@/lib/config';
import { CITY_TIME_ZONE, eventDay, shortDateTime } from '@/lib/format';
import { useCommunity, useRelatedCommunities, useSocialAction } from '@/lib/queries';
import { refused } from '@/lib/query-state';
import { safeExternalUrl } from '@/lib/safe-url';
import { useSessionStatus } from '@/lib/session';
import {
  deleteAnnouncement,
  followCommunity,
  leaveCommunity,
  postAnnouncement,
} from '@/lib/social-api';
import { friendsLine, hiddenListMessage, isHostRole, memberListVisible } from '@/lib/social';
import { colors, space } from '@/lib/theme';

type Detail = Schemas['CommunityDetailDto'];

/** Screens 6.1 and 6.5: the community page, with follow or ask to join, announcements and, for hosts, the host tools. */
export default function CommunityPage() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const query = useCommunity(slug);

  if (query.isPending) {
    return (
      <Screen edges={['bottom']}>
        <CardSkeletons count={2} />
      </Screen>
    );
  }
  const missing = query.error instanceof ApiRequestError && query.error.status === 404;
  // A failed background refetch keeps the page, and a half-written announcement with it.
  if (query.isLoadingError || (query.isError && (missing || refused(query.error)))) {
    return (
      <Screen edges={['bottom']}>
        {missing ? (
          <EmptyCard message={t('community.notFound')} />
        ) : (
          <ErrorState onRetry={() => void query.refetch()} />
        )}
      </Screen>
    );
  }
  return (
    <Community
      c={query.data}
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
    />
  );
}

function Community({
  c,
  refreshing,
  onRefresh,
}: {
  c: Detail;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const signedIn = useSessionStatus() === 'signedIn';
  const related = useRelatedCommunities(c.slug);
  const role = c.viewer.role;
  const hosting = isHostRole(role);
  const active = c.status === 'active';
  const friends = friendsLine(c.friendsInIt);
  const listVisible = memberListVisible(c.memberListVisibility, role);
  const pageUrl = `${config.webUrl.replace(/\/+$/, '')}/c/${encodeURIComponent(c.slug)}`;
  const chatUrl = safeExternalUrl(c.chatLink);

  return (
    <Screen edges={['bottom']} refreshing={refreshing} onRefresh={onRefresh}>
      <Stack.Screen options={{ title: c.name }} />
      {!active && (
        <Card>
          <Text variant="bodyStrong">{t('community.archived')}</Text>
        </Card>
      )}

      <View style={styles.gap}>
        <Text variant="display">{c.name}</Text>
        <View style={styles.inline}>
          <UsersThree size={20} color={colors.textMuted} />
          <Text tone="muted">{t('community.membersCount', { count: c.memberCount })}</Text>
          {c.neighbourhood ? (
            <>
              <MapPin size={20} color={colors.textMuted} />
              <Text tone="muted">{c.neighbourhood}</Text>
            </>
          ) : null}
        </View>
        {friends ? <Text variant="small">{friends}</Text> : null}
      </View>

      {active &&
        (!signedIn ? null : hosting ? (
          <Card tone="warm">
            <View style={styles.inline}>
              <CrownSimple size={22} weight="fill" color={colors.accentPressed} />
              <Text variant="subheading" tone="accent">
                {t('community.youHost')}
              </Text>
            </View>
            {c.pendingRequests > 0 && (
              <Text variant="smallStrong">
                {t('community.pendingRequests', { count: c.pendingRequests })}
              </Text>
            )}
            <View style={styles.wrap}>
              <Button
                label={t('community.manageMembers')}
                onPress={() => router.push(`/c/${encodeURIComponent(c.slug)}/members` as never)}
              />
              <Button
                tone="secondary"
                label={t('community.edit')}
                onPress={() => void Linking.openURL(`${pageUrl}/edit`)}
              />
            </View>
          </Card>
        ) : (
          <Membership
            slug={c.slug}
            name={c.name}
            joinPolicy={c.joinPolicy}
            role={role === 'member' || role === 'pending' ? role : 'none'}
            privateFollow={c.viewer.privateFollow}
            askAgainFrom={c.viewer.askAgainFrom}
          />
        ))}

      {c.description ? <Text>{c.description}</Text> : null}

      {c.tags.length > 0 && (
        <View style={styles.wrap}>
          {c.tags.map((tag) => (
            <Tag key={tag.id} label={tag.label} />
          ))}
        </View>
      )}

      {/* Members only (the API); the same notice and label as the event link (ADR 0047). */}
      {chatUrl ? <ChatLinkButton link={chatUrl} host={hosting} /> : null}

      <View style={styles.gap}>
        <Text variant="heading">{t('community.upcoming')}</Text>
        {c.upcoming.length ? (
          <EventList events={c.upcoming} />
        ) : (
          <Text tone="muted">{t('community.noUpcoming')}</Text>
        )}
        {hosting && active && (
          <Button
            tone="secondary"
            label={t('nav.create')}
            onPress={() =>
              router.navigate({
                pathname: '/create',
                params: { community: c.slug },
              })
            }
          />
        )}
      </View>

      {(c.announcements.length > 0 || (hosting && active)) && (
        <View style={styles.gap}>
          <View style={styles.inline}>
            <Megaphone size={24} color={colors.text} />
            <Text variant="heading">{t('community.announcements')}</Text>
          </View>
          {hosting && active && <AnnouncementForm slug={c.slug} />}
          {c.announcements.length === 0 ? (
            <Text tone="muted">{t('community.noAnnouncements')}</Text>
          ) : (
            c.announcements.map((a) => (
              <Announcement key={a.id} slug={c.slug} a={a} hosting={hosting} signedIn={signedIn} />
            ))
          )}
        </View>
      )}

      {c.hosts.length > 0 && (
        <View style={styles.gap}>
          <Text variant="heading">{t('community.hosts')}</Text>
          <PeopleChips people={c.hosts} />
        </View>
      )}

      {c.regulars.length > 0 && (
        <View style={styles.gap}>
          <View style={styles.inline}>
            <Medal size={24} color={colors.text} />
            <Text variant="heading">{t('community.regulars')}</Text>
          </View>
          <Text variant="small" tone="muted">
            {t('community.regularsHelp')}
          </Text>
          <PeopleChips people={c.regulars} />
        </View>
      )}

      {signedIn && (
        <View style={styles.gap}>
          <Text variant="heading">{t('community.members')}</Text>
          {listVisible ? (
            <Button
              tone="secondary"
              label={t('community.viewMembers')}
              onPress={() => router.push(`/c/${encodeURIComponent(c.slug)}/members` as never)}
            />
          ) : (
            <Text tone="muted">{hiddenListMessage(c.memberListVisibility)}</Text>
          )}
        </View>
      )}

      {/* ADR 0050: members only; the API answers 403 to anyone else, and the section stays hidden. */}
      {signedIn && active && (role === 'member' || hosting) && <CommunityRecaps slug={c.slug} />}

      {related.data && related.data.length > 0 && (
        <View style={styles.gap}>
          <Text variant="heading">{t('community.related')}</Text>
          <CommunityList communities={related.data} />
        </View>
      )}

      {active && (
        <View style={styles.gap}>
          <Button
            tone="secondary"
            label={t('event.share')}
            icon={<ShareNetwork size={20} color={colors.text} />}
            onPress={() =>
              void Share.share({ message: `${c.name} ${pageUrl}`, url: pageUrl, title: c.name })
            }
          />
          <MessagingShareButtons text={t('event.shareText', { title: c.name })} url={pageUrl} />
        </View>
      )}

      {signedIn && !hosting && (
        <ReportButton target={{ type: 'community', id: c.id }} label={t('community.report')} />
      )}
    </Screen>
  );
}

function PeopleChips({ people }: { people: Schemas['PersonDto'][] }) {
  const router = useRouter();
  return (
    <View style={styles.wrap}>
      {people.map((p) => (
        <Pressable
          key={p.username}
          onPress={() => router.push(`/u/${encodeURIComponent(p.username)}` as never)}
        >
          <PersonChip name={p.displayName} />
        </Pressable>
      ))}
    </View>
  );
}

/** Screen 6.1: follow (optionally privately), ask to join, withdraw, leave. */
function Membership({
  slug,
  name,
  joinPolicy,
  role,
  privateFollow,
  askAgainFrom,
}: {
  slug: string;
  name: string;
  joinPolicy: Detail['joinPolicy'];
  role: 'member' | 'pending' | 'none';
  privateFollow: boolean;
  /** Set when a host declined the viewer's request: asking again waits until then. */
  askAgainFrom?: string;
}) {
  const [quietly, setQuietly] = useState(false);
  const follow = useSocialAction(followCommunity);
  const leave = useSocialAction((s: string) => leaveCommunity(s));
  const error = follow.error ?? leave.error;

  if (role === 'member') {
    return (
      <Card>
        <View style={styles.inline}>
          <CheckCircle size={22} weight="fill" color={colors.success} />
          <Text variant="bodyStrong" tone="success">
            {privateFollow ? t('community.followingPrivately') : t('community.following')}
          </Text>
        </View>
        {privateFollow && (
          <Text variant="small" tone="muted">
            {t('community.privateFollowNote')}
          </Text>
        )}
        <ErrorNotice error={error} />
        <ConfirmButton
          label={t('community.leave')}
          question={t('community.leaveConfirm', { name })}
          confirmLabel={t('community.leave')}
          loading={leave.isPending}
          onConfirm={() => leave.mutate(slug)}
        />
      </Card>
    );
  }

  if (role === 'pending') {
    return (
      <Card>
        <View style={styles.inline}>
          <Hourglass size={22} color={colors.accent} />
          <Text variant="bodyStrong">{t('community.requested')}</Text>
        </View>
        <Text variant="small" tone="muted">
          {t('community.requestedHelp')}
        </Text>
        <ErrorNotice error={error} />
        <Button
          tone="secondary"
          label={t('community.withdrawRequest')}
          loading={leave.isPending}
          onPress={() => leave.mutate(slug)}
        />
      </Card>
    );
  }

  if (joinPolicy === 'request' && askAgainFrom) {
    return (
      <Card>
        <Text tone="muted">
          {t('community.declinedHelp', { date: eventDay(askAgainFrom, CITY_TIME_ZONE) })}
        </Text>
      </Card>
    );
  }

  return (
    <Card>
      <Button
        size="lg"
        label={joinPolicy === 'request' ? t('community.requestToJoin') : t('community.follow')}
        loading={follow.isPending}
        onPress={() => follow.mutate({ slug, privateFollow: quietly })}
      />
      <Checkbox
        label={t('community.followPrivately')}
        help={t('community.followPrivatelyHelp')}
        checked={quietly}
        onChange={setQuietly}
      />
      <ErrorNotice error={error} />
    </Card>
  );
}

/** Screen 6.5: hosts only, short, no replies. */
function AnnouncementForm({ slug }: { slug: string }) {
  const [body, setBody] = useState('');
  const post = useSocialAction(postAnnouncement);
  return (
    <Card>
      <TextField
        label={t('community.announce')}
        placeholder={t('community.announcePlaceholder')}
        help={`${t('community.announceHelp')} (${body.length} / ${ANNOUNCEMENT_MAX})`}
        value={body}
        onChangeText={setBody}
        maxLength={ANNOUNCEMENT_MAX}
        multiline
      />
      <ErrorNotice error={post.error} />
      <Button
        tone="secondary"
        label={t('community.post')}
        loading={post.isPending}
        disabled={!body.trim()}
        onPress={() => post.mutate({ slug, body: body.trim() }, { onSuccess: () => setBody('') })}
      />
    </Card>
  );
}

function Announcement({
  slug,
  a,
  hosting,
  signedIn,
}: {
  slug: string;
  a: Schemas['AnnouncementDto'];
  hosting: boolean;
  signedIn: boolean;
}) {
  const remove = useSocialAction(deleteAnnouncement);
  return (
    <Card>
      <Text>{a.body}</Text>
      <Text variant="small" tone="muted">
        {t('community.postedBy', { name: a.author.displayName, when: shortDateTime(a.createdAt) })}
      </Text>
      {hosting && (
        <>
          <ErrorNotice error={remove.error} />
          <ConfirmButton
            tone="quiet"
            label={t('community.deletePost')}
            question={t('community.deleteConfirm')}
            confirmLabel={t('community.deletePost')}
            loading={remove.isPending}
            onConfirm={() => remove.mutate({ slug, id: a.id })}
          />
        </>
      )}
      {signedIn && !hosting && (
        <ReportButton
          target={{ type: 'announcement', id: a.id }}
          label={t('community.reportAnnouncement')}
        />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space[4] },
  inline: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space[2] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
