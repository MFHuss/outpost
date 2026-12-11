import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowsClockwise,
  Clock,
  House,
  LockSimple,
  MapPin,
  ShareNetwork,
  UsersThree,
  WhatsappLogo,
} from 'phosphor-react-native';
import { Linking, Pressable, Share, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { PersonChip } from '@/components/avatar';
import { AfterEvent } from '@/components/after-event';
import { Button } from '@/components/button';
import { GoQuietly } from '@/components/go-quietly';
import { InvitePanel } from '@/components/invite-panel';
import { FilterChip } from '@/components/chip';
import { JoinPanel } from '@/components/join-panel';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { SpotsBar } from '@/components/spots-bar';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { ApiRequestError } from '@/lib/api';
import { config } from '@/lib/config';
import { eventShareUrl, eventState, socialState } from '@/lib/event-state';
import { eventDay, eventTimes } from '@/lib/format';
import { useEvent } from '@/lib/queries';
import { useSessionStatus } from '@/lib/session';
import { colors, radius, shadows, space, tapTarget } from '@/lib/theme';

/**
 * Screen 4.1, the key screen. Opens from Explore, Plans, the inbox, a push, or
 * a shared link (outpost://e/<slug>, or https://<domain>/e/<slug> once
 * universal links are set up). Readable signed out, like the web page.
 */
export default function EventPage() {
  const router = useRouter();
  const { slug, invite } = useLocalSearchParams<{ slug: string; invite?: string }>();
  const signedIn = useSessionStatus() === 'signedIn';
  const query = useEvent(slug, invite);

  const header = (
    <Stack.Screen
      options={{
        headerLeft: router.canGoBack()
          ? undefined
          : () => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('nav.home')}
                onPress={() => router.replace('/')}
                style={styles.headerButton}
              >
                <House size={24} color={colors.text} />
              </Pressable>
            ),
      }}
    />
  );

  if (query.isPending) {
    return (
      <Screen edges={['bottom']}>
        {header}
        <CardSkeletons count={1} />
      </Screen>
    );
  }
  if (query.isError) {
    const missing = query.error instanceof ApiRequestError && query.error.status === 404;
    return (
      <Screen edges={['bottom']}>
        {header}
        {missing ? (
          <EmptyCard message={t('event.notFound')} />
        ) : (
          <ErrorState onRetry={() => void query.refetch()} />
        )}
      </Screen>
    );
  }

  const event = query.data;
  const s = eventState(event, signedIn);
  const social = socialState(event, signedIn);
  const shareUrl = eventShareUrl(config.webUrl, event, invite);
  const shareText = t('event.shareText', { title: event.title });

  return (
    <Screen
      edges={['bottom']}
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
    >
      {header}
      {s.banner && (
        <Notice
          message={s.banner}
          detail={event.status === 'cancelled_by_host' ? event.cancelReason : null}
        />
      )}

      <View style={styles.head}>
        <Text variant="smallStrong" tone="accent">
          {eventDay(event.startsAtLocal, event.timezone)}
        </Text>
        <Text variant="display">{event.title}</Text>
        <Text tone="muted">{t('event.hostedBy', { name: event.host.displayName })}</Text>
      </View>

      {social.wasThere && <AfterEvent eventId={event.id} />}

      <View style={styles.facts}>
        <View style={styles.fact}>
          <Clock size={22} color={colors.accent} />
          <View style={styles.flex}>
            <Text
              variant="bodyStrong"
              accessibilityLabel={`${t('event.when')}: ${eventTimes(event.startsAtLocal, event.endsAtLocal, event.timezone)}`}
            >
              {eventTimes(event.startsAtLocal, event.endsAtLocal, event.timezone)}
            </Text>
            {event.repeat !== 'none' && (
              <View style={styles.inline}>
                <ArrowsClockwise size={16} color={colors.textMuted} />
                <Text variant="small" tone="muted">
                  {event.repeat === 'weekly' ? t('event.recurring') : t('event.recurringBiweekly')}
                </Text>
              </View>
            )}
          </View>
        </View>
        <View style={styles.fact}>
          {event.place ? (
            <MapPin size={22} color={colors.accent} weight="fill" />
          ) : (
            <LockSimple size={22} color={colors.accent} />
          )}
          <View style={styles.flex}>
            {event.place ? (
              <>
                <Text variant="bodyStrong">{event.place.name}</Text>
                <Text variant="small" tone="muted">
                  {event.place.address}
                </Text>
                <Button
                  tone="quiet"
                  label={t('event.openMap')}
                  onPress={() =>
                    void Linking.openURL(
                      `https://www.google.com/maps/search/?api=1&query=${event.place!.lat},${event.place!.lng}`,
                    )
                  }
                />
              </>
            ) : (
              <>
                <Text variant="bodyStrong">{event.cityName}</Text>
                <Text variant="small" tone="muted">
                  {t('event.locationHidden')}
                </Text>
              </>
            )}
          </View>
        </View>
      </View>

      <View style={styles.section}>
        <SpotsBar spots={event.spots} mode="free" />
        {event.visibility === 'approval' && !s.hosting && (
          <Text variant="small" tone="muted">
            {t('event.approvalNeeded')}
          </Text>
        )}
        <JoinPanel event={event} state={s.panel} invite={invite} shareUrl={shareUrl} />
        {social.canGoQuietly && (
          <GoQuietly eventId={event.id} visibility={event.attendanceVisibility ?? 'friends'} />
        )}
        {social.canInvite && <InvitePanel eventId={event.id} />}
      </View>

      {event.description ? (
        <View style={styles.section}>
          <Text variant="heading">{t('event.about')}</Text>
          <Text>{event.description}</Text>
        </View>
      ) : null}

      {event.tags.length > 0 && (
        <View style={styles.wrap}>
          {event.tags.map((tag) => (
            <FilterChip
              key={tag.id}
              label={tag.label}
              selected={false}
              onPress={() => router.navigate({ pathname: '/explore', params: { tag: tag.slug } })}
            />
          ))}
        </View>
      )}

      <View style={styles.section}>
        <View style={styles.inline}>
          <UsersThree size={24} color={colors.text} />
          <Text variant="heading">{t('event.whosGoing')}</Text>
        </View>
        {event.going.count === 0 ? (
          <Text tone="muted">{t('event.noOneYet')}</Text>
        ) : (
          <>
            <Text tone="muted">{t('event.goingCount', { count: event.going.count })}</Text>
            {event.going.named.length > 0 && (
              <View style={styles.wrap}>
                {event.going.named.map((p) => (
                  <PersonChip key={p.username} name={p.displayName} />
                ))}
              </View>
            )}
            {s.quietCount > 0 && event.going.named.length > 0 && (
              <Text variant="small" tone="muted">
                {t('event.goingQuietly', { count: s.quietCount })}
              </Text>
            )}
          </>
        )}
      </View>

      {s.live && (
        <View style={styles.section}>
          <Text variant="heading">{t('event.share')}</Text>
          <View style={styles.wrap}>
            <Button
              tone="secondary"
              label={t('event.share')}
              icon={<ShareNetwork size={20} color={colors.text} />}
              onPress={() =>
                void Share.share({
                  message: `${shareText} ${shareUrl}`,
                  url: shareUrl,
                  title: event.title,
                })
              }
            />
            <Button
              tone="secondary"
              label={t('event.shareWhatsApp')}
              icon={<WhatsappLogo size={20} color={colors.text} />}
              onPress={() =>
                void Linking.openURL(
                  `https://wa.me/?text=${encodeURIComponent(`${shareText} ${shareUrl}`)}`,
                )
              }
            />
          </View>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[2] },
  facts: {
    gap: space[4],
    padding: space[5],
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  fact: { flexDirection: 'row', gap: space[3] },
  flex: { flex: 1, gap: 2, alignItems: 'flex-start' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  section: { gap: space[3] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  headerButton: {
    width: tapTarget,
    height: tapTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
