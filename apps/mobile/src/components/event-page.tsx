// The pieces of the event page around the join panels (W5 and M3 of the build plan). What they
// say comes from @outpost/validation (event-page.ts), the same rules as the web's page.
import { Image } from 'expo-image';
import { ShieldCheck } from 'phosphor-react-native';
import { useEffect, useRef, type RefObject } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { noPhotoText, type CommitBarText, type CountLine, type Step } from '@outpost/validation';
import { focusOn } from '@/lib/announce';
import { colors, fonts, paper, radius, space } from '@/lib/theme';
import { Button } from './button';
import { Card, SectionTitle } from './card';
import { Note } from './note';
import type { ScreenHandle } from './screen';
import { Text, type TextTone } from './text';

type Detail = Schemas['EventDetailDto'];

/**
 * The start time and the day, large, where there is no photo. Never a stock picture. The lines
 * under it say the same at full size, so it is hidden from screen readers and grows less.
 */
export function NoPhoto({ event, style }: { event: Detail; style?: object }) {
  const { time, line } = noPhotoText(event);
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.noPhoto, style]}
    >
      <Text style={styles.bigTime} maxFontSizeMultiplier={1.3}>
        {time}
      </Text>
      <Text>{line}</Text>
    </View>
  );
}

/** The photo, edge to edge. `first`: nothing is above it, so it starts at the header. */
export function EventCover({ event, first }: { event: Detail; first: boolean }) {
  const bleed = [styles.bleed, first && styles.first];
  if (!event.coverUrl) return <NoPhoto event={event} style={bleed} />;
  return (
    <Image
      source={{ uri: event.coverUrl }}
      contentFit="cover"
      accessible={false}
      style={[styles.cover, bleed]}
    />
  );
}

/**
 * Why "I'm in too" on Home led here. The page opens at it, and a screen reader starts there: the
 * button they pressed is on another screen. The focus reads it, so it is not announced as well.
 */
export function JoinRefused({
  words,
  page,
}: {
  words: string;
  page: RefObject<ScreenHandle | null>;
}) {
  const box = useRef<View>(null);
  useEffect(() => {
    // Once the screen has slid in and been laid out.
    const timer = setTimeout(() => {
      if (box.current) page.current?.jumpTo(box.current);
      focusOn(box.current);
    }, 400);
    return () => clearTimeout(timer);
  }, [page]);
  return (
    <View ref={box} accessible accessibilityLabel={words} style={styles.refused}>
      <Text variant="bodyStrong">{words}</Text>
    </View>
  );
}

const LINE_TONE: Record<CountLine['tone'], TextTone> = {
  signal: 'signal',
  good: 'accent',
  plain: 'muted',
};

/** What it costs and who is in, in one box, and the promise about the card when it is true. */
export function SummaryBox({
  price,
  count,
  lines,
  promise,
}: {
  /** "$33 all in", or "Free". */
  price: string;
  /** "6 of 11 in" */
  count: string;
  lines: CountLine[];
  promise: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / Math.min(fontScale, 1.6) < 320;
  return (
    <View style={styles.box}>
      <View style={stacked ? styles.stackedCells : styles.cells}>
        <View style={stacked ? undefined : styles.cell}>
          <Text variant="heading" accessibilityRole="text">
            {price}
          </Text>
        </View>
        <View style={stacked ? styles.under : [styles.cell, styles.beside]}>
          <Text variant="heading" accessibilityRole="text">
            {count}
          </Text>
          {lines.map((line) => (
            <Text
              key={line.text}
              variant={line.tone === 'plain' ? 'small' : 'smallStrong'}
              tone={LINE_TONE[line.tone]}
            >
              {line.text}
            </Text>
          ))}
        </View>
      </View>
      {promise && (
        <View style={styles.promise}>
          <ShieldCheck size={24} color={colors.accentPressed} />
          <Text variant="bodyStrong" style={styles.flex}>
            {t('event.chargeNotice')}
          </Text>
        </View>
      )}
    </View>
  );
}

/** "What happens, in order": the money and the day as one list, a dot for each step. */
export function Timeline({ steps }: { steps: Step[] }) {
  if (steps.length === 0) return null;
  return (
    <View style={styles.section}>
      <SectionTitle>{t('eventPage.order')}</SectionTitle>
      <View accessibilityRole="list">
        {steps.map((step, i) => {
          const money = step.tone === 'money';
          return (
            // One stop for a screen reader: when, what, and what it means.
            <View key={step.key} accessible style={styles.step}>
              <View style={styles.rail}>
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: money ? colors.signalLine : colors.accent },
                  ]}
                />
                {i < steps.length - 1 && <View style={styles.line} />}
              </View>
              <View style={[styles.stepWords, i === steps.length - 1 && styles.lastStep]}>
                {step.when && (
                  <Text variant="smallStrong" tone={money ? 'signal' : 'accent'}>
                    {step.when}
                  </Text>
                )}
                <Text variant="bodyStrong">{step.title}</Text>
                {step.body && <Text tone="muted">{step.body}</Text>}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/**
 * "Coming on your own?": what happens on arrival, in the host's words. The API returns the note
 * only to people who may see the exact place, so with no note there is nothing here, not even a
 * hint that one exists.
 */
export function Arrival({
  note,
  hostName,
  upcoming,
}: {
  note: string | null | undefined;
  hostName: string;
  /** "Here is what happens when you get there" is only true of a plan still to come. */
  upcoming: boolean;
}) {
  if (!note) return null;
  return (
    <Card tone="warm" title={t('eventPage.alone')}>
      {upcoming && <Text>{t('eventPage.aloneBody')}</Text>}
      <View style={styles.arrivalNote}>
        <Note wide by={t('eventPage.yourHost', { name: hostName })}>
          {note}
        </Note>
      </View>
    </Card>
  );
}

/**
 * The price and a way to the join section, at the foot of the screen until that section is on
 * it. It joins nothing itself, so there is one copy of the join and nothing is said twice.
 */
export function CommitBar({
  price,
  note,
  label,
  onPress,
}: CommitBarText & { onPress: () => void }) {
  return (
    <View style={styles.bar}>
      <View style={styles.barWords} accessible>
        <Text variant="subheading">{price}</Text>
        <Text variant="caption" tone="muted">
          {note}
        </Text>
      </View>
      <View style={styles.barButton}>
        <Button size="lg" block label={label} onPress={onPress} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  refused: {
    width: '100%',
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  flex: { flex: 1 },
  section: { gap: space[4] },
  bleed: { marginHorizontal: -space[5] },
  first: { marginTop: -space[5] },
  cover: { height: 270, backgroundColor: colors.surfaceMuted },
  noPhoto: {
    minHeight: 150,
    justifyContent: 'flex-end',
    gap: space[1],
    paddingHorizontal: space[5],
    paddingVertical: space[4],
    backgroundColor: colors.signalSurface,
  },
  bigTime: { fontFamily: fonts.bodyBold, fontSize: 40, lineHeight: 48, letterSpacing: -0.6 },
  box: { ...paper, padding: space[4], gap: space[3] },
  cells: { flexDirection: 'row' },
  stackedCells: { gap: space[3] },
  cell: { flex: 1, gap: space[1] },
  beside: {
    paddingStart: space[4],
    borderStartWidth: 1,
    borderColor: colors.border,
  },
  under: {
    gap: space[1],
    paddingTop: space[3],
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  promise: {
    flexDirection: 'row',
    gap: space[2],
    paddingTop: space[3],
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  step: { flexDirection: 'row', gap: space[3] },
  rail: { width: 24, alignItems: 'center' },
  dot: { width: 12, height: 12, marginTop: 4, borderRadius: radius.pill },
  line: { flex: 1, width: 2, marginTop: space[1], backgroundColor: colors.border },
  stepWords: { flex: 1, gap: 2, paddingBottom: space[6] },
  lastStep: { paddingBottom: 0 },
  arrivalNote: { paddingVertical: space[2] },
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space[4],
    rowGap: space[2],
  },
  barWords: { flexGrow: 1, flexShrink: 1, flexBasis: 110 },
  barButton: { flexGrow: 2, flexShrink: 1, flexBasis: 170 },
});
