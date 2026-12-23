import { router } from 'expo-router';
import { useState, type ReactNode, type Ref } from 'react';
import { Pressable, StyleSheet, View, type Text as RNText } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { useAnnounceOnIos } from '@/lib/announce';
import { errorKey } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { openUntil, type Plan } from '@/lib/home-week';
import { spoken } from '@/lib/plan-card';
import { useSocialAction } from '@/lib/queries';
import { followCommunity } from '@/lib/social-api';
import { colors, paper, space, tapTarget } from '@/lib/theme';
import { Avatar } from './avatar';
import { Button } from './button';
import { EventCard } from './event-card';
import { ErrorNotice } from './notice';
import { Text } from './text';

// What comes after the seven days on Home. Each part is left out when there is nothing in it.

const LATER_MAX = 10;
const ANNOUNCEMENTS_MAX = 3;

const openPerson = (username: string) => router.push(`/u/${encodeURIComponent(username)}` as never);
const openCommunity = (slug: string) => router.push(`/c/${encodeURIComponent(slug)}` as never);

/** Plans beyond the seven days, the person's own first. */
export function Later({ events }: { events: Plan[] }) {
  const [open, setOpen] = useState(false);
  if (!events.length) return null;
  const list = (part: Plan[]) =>
    part.map((e) => <EventCard key={e.id} event={e} variant="row" showDate />);
  const rest = events.slice(LATER_MAX);
  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text variant="heading">{t('week.later')}</Text>
        <Button
          tone="quiet"
          label={t('home.seeYourPlans')}
          onPress={() => router.navigate('/plans')}
        />
      </View>
      {list(events.slice(0, LATER_MAX))}
      {rest.length > 0 && (
        <Button
          tone="quiet"
          label={open ? t('week.showLess') : t('week.showMore', { count: rest.length })}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
        />
      )}
      {open && list(rest)}
    </View>
  );
}

/** Friends who said they are open to plans. A note has an end, not a day, so it is not in the week. */
export function OpenToPlans({ open, now }: { open: Schemas['HomeOpenToPlansDto'][]; now: Date }) {
  if (!open.length) return null;
  return (
    <View style={styles.section}>
      <Text variant="heading">{t('home.openToPlans')}</Text>
      {open.map(({ person, text, until: at }) => {
        const until = openUntil(at, now);
        return (
          <Pressable
            key={person.username}
            accessibilityRole="link"
            accessibilityLabel={spoken([person.displayName, text, until])}
            onPress={() => openPerson(person.username)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <Avatar name={person.displayName} url={person.avatarUrl} />
            <View style={styles.words}>
              <Text variant="bodyStrong">{person.displayName}</Text>
              <Text>{`“${text}”`}</Text>
              <Text variant="small" tone="muted">
                {until}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The latest from communities the person follows. */
export function Announcements({
  announcements,
}: {
  announcements: Schemas['HomeAnnouncementDto'][];
}) {
  if (!announcements.length) return null;
  return (
    <View style={styles.section}>
      <Text variant="heading">{t('community.announcements')}</Text>
      {announcements.slice(0, ANNOUNCEMENTS_MAX).map((a) => (
        <View key={a.id} style={styles.paper}>
          <Pressable
            accessibilityRole="link"
            onPress={() => openCommunity(a.community.slug)}
            style={({ pressed }) => [styles.poster, pressed && styles.pressed]}
          >
            <Text variant="bodyStrong">
              {t('home.announcement', { community: a.community.name })}
            </Text>
            <Text variant="small" tone="muted">
              {shortDateTime(a.createdAt)}
            </Text>
          </Pressable>
          <Text>{a.body}</Text>
        </View>
      ))}
    </View>
  );
}

/** A few communities to follow, for someone with no people here yet. */
export function Communities({
  communities,
  title,
  titleRef,
  onFollowed,
}: {
  communities: Schemas['CommunitySummaryDto'][];
  title: string;
  titleRef?: Ref<RNText>;
  onFollowed: (name: string) => void;
}) {
  if (!communities.length) return null;
  return (
    <View style={styles.section}>
      <SectionHead title={title} body={t('week.communitiesBody')} titleRef={titleRef} />
      <View>
        {communities.map((c, i) => (
          <View key={c.id} style={[styles.community, i > 0 ? styles.divided : styles.firstRow]}>
            <Pressable
              accessibilityRole="link"
              onPress={() => openCommunity(c.slug)}
              style={({ pressed }) => [styles.row, styles.name, pressed && styles.pressed]}
            >
              <Avatar name={c.name} url={c.coverUrl} square />
              <View style={styles.words}>
                <Text variant="bodyStrong">{c.name}</Text>
                <Text variant="small" tone="muted">
                  {t('community.membersCount', { count: c.memberCount })}
                  {c.neighbourhood ? ` · ${c.neighbourhood}` : ''}
                </Text>
              </View>
            </Pressable>
            {/* Asking to join, or following privately, is on the community's page. */}
            {c.joinPolicy === 'open' && (
              <Follow slug={c.slug} name={c.name} onFollowed={onFollowed} />
            )}
          </View>
        ))}
      </View>
    </View>
  );
}

function Follow({
  slug,
  name,
  onFollowed,
}: {
  slug: string;
  name: string;
  onFollowed: (name: string) => void;
}) {
  const follow = useSocialAction(followCommunity);
  useAnnounceOnIos(follow.error ? tDynamic(errorKey(follow.error)) : null);
  return (
    <>
      <Button
        tone="secondary"
        label={t('community.follow')}
        accessibilityLabel={t('week.followName', { name })}
        loading={follow.isPending}
        onPress={() =>
          // This button is gone by then: Home has loaded again, with the community followed.
          follow.mutateAsync({ slug, privateFollow: false }).then(
            () => onFollowed(name),
            () => {},
          )
        }
      />
      {follow.error && (
        <View style={styles.problem}>
          <ErrorNotice error={follow.error} />
        </View>
      )}
    </>
  );
}

export function SectionHead({
  title,
  body,
  titleRef,
}: {
  title: string;
  body: ReactNode;
  titleRef?: Ref<RNText>;
}) {
  return (
    <View style={styles.sectionHead}>
      <Text variant="heading" ref={titleRef}>
        {title}
      </Text>
      <Text variant="small" tone="muted">
        {body}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[5] },
  sectionHead: { gap: space[1] },
  pressed: { opacity: 0.7 },
  // The link drops under the heading when large text leaves no room beside it.
  head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space[3],
  },
  row: { minHeight: tapTarget + 4, flexDirection: 'row', alignItems: 'flex-start', gap: space[3] },
  words: { flex: 1, gap: 2 },
  paper: { ...paper, gap: space[1], padding: space[4] },
  poster: { minHeight: tapTarget + 4, justifyContent: 'center' },
  community: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space[3],
    paddingVertical: space[4],
  },
  firstRow: { paddingTop: 0 },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  // Beside "Follow" while there is room for a name; with large text the button goes under it.
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 180 },
  problem: { flexBasis: '100%' },
});
