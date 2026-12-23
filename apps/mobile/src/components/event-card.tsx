import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Check, Info } from 'phosphor-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { planCard, type PlanCardOptions } from '@/lib/plan-card';
import { colors, fonts, radius, space } from '@/lib/theme';
import { Avatar, AvatarStack } from './avatar';
import { Tag } from './chip';
import { Note } from './note';
import { Text } from './text';

type Summary = Schemas['EventSummaryDto'];

/**
 * A plan: when, what, who is in, and whether it happens (ADR 0062). The words come from
 * lib/plan-card.ts. The card is one link; `action` sits beside it, not inside, because VoiceOver
 * can't reach a button inside a link.
 */
export function EventCard({
  event,
  variant = 'photo',
  showNote = false,
  showTags = variant === 'photo',
  action,
  ...options
}: {
  event: Summary;
  /**
   * photo: the full card. row: a small picture beside the text, for the person's own plans and
   * the second and later plans of a day.
   */
  variant?: 'photo' | 'row';
  /** Show the host's note, if there is one, on the photo card. At most two notes on a screen. */
  showNote?: boolean;
  /** Who a plan is for ("Beginner friendly"). On for the photo card; a row says it when asked. */
  showTags?: boolean;
  /** One button under the text. */
  action?: ReactNode;
} & PlanCardOptions) {
  const c = planCard(event, options);
  const photo = variant === 'photo';
  const small = photo ? 'small' : 'caption';
  const strong = photo ? 'smallStrong' : 'captionStrong';
  const note = photo && showNote ? event.hostNote : null;

  return (
    <View>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={note ? `${c.label} ${note} ${event.host.displayName}` : c.label}
        // Not <Link asChild>: it drops a style function.
        onPress={() => router.navigate({ pathname: '/e/[slug]', params: { slug: event.slug } })}
        style={({ pressed }) => [photo ? styles.photoCard : styles.row, pressed && styles.pressed]}
      >
        {photo ? (
          <View>
            <Cover event={event} card={c} />
            {note ? (
              <View style={styles.note}>
                <Note by={event.host.displayName}>{note}</Note>
              </View>
            ) : null}
          </View>
        ) : (
          <Thumbnail coverUrl={event.coverUrl} time={c.time} />
        )}
        <View style={photo ? styles.text : [styles.text, styles.beside]}>
          {c.badge && (
            <View style={[styles.badge, c.badge.tone === 'success' ? styles.in : styles.other]}>
              {c.badge.tone === 'success' && (
                <Check size={14} weight="bold" color={colors.accentPressed} />
              )}
              <Text
                variant="caption"
                tone={c.badge.tone === 'success' ? 'accent' : 'muted'}
                style={styles.badgeText}
              >
                {c.badge.label}
              </Text>
            </View>
          )}
          <Text variant={strong} tone={c.ahead ? 'signal' : 'muted'}>
            {c.whenLine}
          </Text>
          <Text variant={photo ? 'subheading' : 'bodyStrong'}>{event.title}</Text>
          <Text variant={small} tone={photo ? 'default' : 'muted'}>
            {/* In a row there is no photo to put the host on. */}
            {!photo && c.from ? `${c.from.line}. ${c.meta}` : c.meta}
          </Text>
          {c.fate && (
            <Text variant={strong} tone={c.fate.tone}>
              {c.fate.line}
            </Text>
          )}
          {c.friends && (
            <View style={styles.friends}>
              <AvatarStack people={event.friendsGoing} />
              <Text variant={small} tone="muted" style={styles.shrink}>
                {c.friends}
              </Text>
            </View>
          )}
          {showTags && c.tags.length > 0 && (
            <View style={styles.tags}>
              {c.tags.map((tag) => (
                <Tag key={tag.id} label={tag.label} />
              ))}
            </View>
          )}
          {options.reason ? (
            <View style={styles.reason}>
              <Info size={16} color={colors.textMuted} style={styles.reasonIcon} />
              <Text variant="caption" tone="muted" style={styles.shrink}>
                {options.reason}
              </Text>
            </View>
          ) : null}
          {c.paymentNote && <Text variant="captionStrong">{c.paymentNote}</Text>}
          {c.chargeNotice && (
            <Text variant="caption" tone="muted">
              {c.chargeNotice}
            </Text>
          )}
        </View>
      </Pressable>
      {action ? <View style={[styles.action, !photo && styles.actionBeside]}>{action}</View> : null}
    </View>
  );
}

type CardWords = ReturnType<typeof planCard>;

/** The photo with who it's from over its corner, or the start time on peach. Never a stock photo. */
function Cover({ event, card }: { event: Summary; card: CardWords }) {
  const from = card.from && (
    <View style={styles.from}>
      <Avatar name={card.from.name} url={card.from.url} square={card.from.community} size={28} />
      <Text variant="captionStrong" numberOfLines={1} style={styles.shrink}>
        {card.from.line}
      </Text>
    </View>
  );
  if (event.coverUrl) {
    return (
      <View style={styles.photo}>
        <Image
          source={{ uri: event.coverUrl }}
          contentFit="cover"
          recyclingKey={event.id}
          accessible={false}
          style={StyleSheet.absoluteFill}
        />
        {from}
      </View>
    );
  }
  return (
    <View style={[styles.photo, styles.noPhoto]}>
      {from}
      <View style={styles.noPhotoWords}>
        {/* The lines under the block say the same at full size, so these stop growing sooner. */}
        <Text style={styles.bigTime} maxFontSizeMultiplier={1.3}>
          {card.time}
        </Text>
        <Text variant="small">{card.dayLine}</Text>
      </View>
    </View>
  );
}

/** The 76-point picture of a row: the photo, or the start time when there is none. */
function Thumbnail({ coverUrl, time }: { coverUrl?: string | null; time: string }) {
  if (coverUrl) {
    return (
      <Image
        source={{ uri: coverUrl }}
        contentFit="cover"
        accessible={false}
        style={styles.thumb}
      />
    );
  }
  const [clock, ...rest] = time.split(/\s/);
  return (
    <View style={[styles.thumb, styles.thumbTime]}>
      <Text variant="subheading" maxFontSizeMultiplier={1.2}>
        {clock}
      </Text>
      <Text variant="caption" maxFontSizeMultiplier={1.2} style={styles.thumbHalf}>
        {rest.join(' ')}
      </Text>
    </View>
  );
}

/** Photo cards under each other. `showDate` is off where the list is already grouped by day. */
export function EventList({ events, showDate = true }: { events: Summary[]; showDate?: boolean }) {
  return (
    <View style={styles.list}>
      {events.map((e) => (
        <EventCard key={e.id} event={e} showDate={showDate} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[8] },
  photoCard: { gap: 10 },
  row: { flexDirection: 'row', gap: 14 },
  pressed: { opacity: 0.7 },
  photo: {
    minHeight: 150,
    borderRadius: radius.lg,
    overflow: 'hidden',
    padding: space[2],
    backgroundColor: colors.surfaceMuted,
  },
  noPhoto: {
    justifyContent: 'space-between',
    gap: space[3],
    backgroundColor: colors.signalSurface,
  },
  noPhotoWords: { marginTop: 'auto', paddingHorizontal: space[1], paddingBottom: space[1] },
  bigTime: { fontFamily: fonts.bodyBold, fontSize: 40, lineHeight: 48, letterSpacing: -0.6 },
  from: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingVertical: space[1],
    paddingStart: space[1],
    paddingEnd: space[3],
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
  },
  // Over the photo's bottom right, as if stuck on.
  note: { marginTop: -36, alignItems: 'flex-end', paddingStart: space[8], paddingEnd: space[2] },
  text: { gap: space[1], alignItems: 'flex-start' },
  beside: { flex: 1 },
  badge: {
    minHeight: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[1],
    marginBottom: 2,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  in: { backgroundColor: colors.accentSurface, borderColor: colors.accentSurface },
  other: { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
  badgeText: { fontFamily: fonts.bodySemibold, flexShrink: 1 },
  friends: { flexDirection: 'row', alignItems: 'center', gap: space[2], marginTop: space[1] },
  shrink: { flexShrink: 1 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  reason: { flexDirection: 'row', gap: 6, marginTop: space[1] },
  reasonIcon: { marginTop: 1 },
  action: { marginTop: space[3], alignItems: 'flex-start' },
  actionBeside: { marginStart: 76 + 14 },
  thumb: { width: 76, height: 76, borderRadius: radius.md, backgroundColor: colors.surfaceMuted },
  thumbTime: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.signalSurface,
  },
  thumbHalf: { lineHeight: 15 },
});
