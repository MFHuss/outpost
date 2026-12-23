// The pieces of "Make a plan" (app/(tabs)/create.tsx).
import { useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Keyboard, Platform, StyleSheet, TextInput, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import {
  centsFrom,
  EVENT_HOST_NOTE_MAX,
  goNoGoWhen,
  tooLong,
  usedLength,
} from '@outpost/validation';
import { config } from '@/lib/config';
import {
  goNoGoHours,
  payoutsUrl,
  pricePreview,
  REFUND_POLICIES,
  type CreateDraft,
  type PaymentsSetup,
} from '@/lib/create-event';
import { fieldHint } from '@/lib/form';
import { money } from '@/lib/money';
import { payKeys } from '@/lib/payments';
import { colors, fonts, fontSize, noteTilt, shadows, space } from '@/lib/theme';
import { Button } from './button';
import { Card } from './card';
import { ToggleTag } from './chip';
import { OptionRow } from './option-row';
import { useRevealWhen } from './screen';
import { Text } from './text';
import { TextField, type TextFieldProps } from './text-field';
import { VenueSearch } from './venue-search';

export type Change = (change: Partial<CreateDraft>) => void;

/** What the form knows about its fields: their errors, and the one to bring into view. */
export const PlanFormContext = createContext<{
  errors: Record<string, string>;
  goTo: string | null;
  keyboardUp: boolean;
}>({ errors: {}, goTo: null, keyboardUp: false });

/** True from when the keyboard has finished opening, so there is room to scroll to. */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setUp(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return up;
}

/** Scrolled to when it holds the first error after a refused save. */
export function At({
  field,
  focused = false,
  children,
}: {
  field: string;
  /** One of its text fields is being typed in: iOS doesn't move it out from behind the keyboard. */
  focused?: boolean;
  children: ReactNode;
}) {
  const { goTo, keyboardUp } = useContext(PlanFormContext);
  const ref = useRevealWhen(goTo === field || (Platform.OS === 'ios' && focused && keyboardUp));
  return (
    <View ref={ref} style={styles.group}>
      {children}
    </View>
  );
}

/** A text field with its error, by the name the API and the shared rules use. */
export function PlanField({ name, error, ...props }: TextFieldProps & { name: string }) {
  const { errors } = useContext(PlanFormContext);
  const [focused, setFocused] = useState(false);
  return (
    <At field={name} focused={focused}>
      <TextField
        {...props}
        error={error ?? errors[name]}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          props.onBlur?.(e);
        }}
      />
    </At>
  );
}

/** A place search with its error, like `PlanField`. */
export function PlaceField({
  name,
  ...props
}: Omit<ComponentProps<typeof VenueSearch>, 'error'> & { name: string }) {
  const { errors } = useContext(PlanFormContext);
  const [focused, setFocused] = useState(false);
  return (
    <At field={name} focused={focused}>
      <VenueSearch
        {...props}
        error={errors[name]}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
    </At>
  );
}

/** The error of something that is not a text field. TalkBack reads it when it appears. */
export function ErrorLine({ field }: { field: string }) {
  const error = useContext(PlanFormContext).errors[field];
  return error ? (
    <Text variant="smallStrong" tone="danger" accessibilityLiveRegion="polite">
      {error}
    </Text>
  ) : null;
}

/** One choice of a few, with a title. */
export function Choices<T extends string>({
  title,
  options,
  value,
  onChange,
  disabled,
}: {
  title: string;
  options: { value: T; label: string; help?: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={title}>
      <Text variant="smallStrong">{title}</Text>
      {options.map((o) => (
        <OptionRow
          key={o.value}
          label={o.label}
          help={o.help}
          selected={o.value === value}
          disabled={disabled}
          onPress={() => onChange(o.value)}
        />
      ))}
    </View>
  );
}

/** "Too long" while typing, by the API's own rules. Nothing typed is cut off. */
export function longError(
  field: 'hostNote' | 'arrivalNote' | 'dayPlan',
  value: string,
): string | undefined {
  const key = tooLong(field, value);
  return key && tDynamic(key);
}

/** "A note in your own words", drawn as the plan will show it (note.tsx). */
export function HostNoteField({
  value,
  by,
  onChange,
  keepAddressOut,
}: {
  value: string;
  by: string;
  onChange: (note: string) => void;
  keepAddressOut: ReactNode;
}) {
  const { errors } = useContext(PlanFormContext);
  const [focused, setFocused] = useState(false);
  const error = longError('hostNote', value) ?? errors.hostNote;
  const count = t('createPlan.count', { used: usedLength(value), max: EVENT_HOST_NOTE_MAX });
  const help = `${t('createPlan.noteHelp')} ${count}`;
  return (
    <At field="hostNote" focused={focused}>
      <Text variant="smallStrong">{t('createPlan.note')}</Text>
      <View style={styles.note}>
        <TextInput
          accessibilityLabel={t('createPlan.note')}
          accessibilityHint={fieldHint(t('createPlan.noteHelp'), error)}
          multiline
          submitBehavior="blurAndSubmit"
          value={value}
          // One line on the plan, so a line break is a space here too.
          onChangeText={(v) => onChange(v.replace(/\s*\n\s*/g, ' '))}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.noteInput, focused && { borderBottomColor: colors.info }]}
        />
        {by ? (
          <Text variant="captionStrong" style={styles.noteBy}>
            {by}
          </Text>
        ) : null}
      </View>
      {error ? (
        <Text variant="smallStrong" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      <Text variant="small" tone="muted">
        {help}
      </Text>
      {keepAddressOut}
    </At>
  );
}

type Tag = Schemas['TagDto'];
const FOCUS = ['culture_heritage', 'faith', 'language', 'identity', 'life_stage', 'practice'];

/** Every tag a host can pick, grouped as on the web's form. */
export function TagFields({
  tags,
  selected,
  onChange,
}: {
  tags: Tag[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const groups: { title: string; help?: string; tags: Tag[] }[] = [
    ...tags
      .filter((tag) => tag.category === 'activity' && !tag.parentSlug)
      .map((c) => ({ title: c.label, tags: tags.filter((tag) => tag.parentSlug === c.slug) })),
    {
      title: t('create.tagGroupInclusion'),
      tags: tags.filter((tag) => tag.category === 'inclusion'),
    },
    {
      title: t('create.tagGroupFocus'),
      help: t('create.tagGroupFocusHelp'),
      tags: tags.filter((tag) => FOCUS.includes(tag.category)),
    },
  ];
  return groups
    .filter((g) => g.tags.length > 0)
    .map((g) => (
      <View key={g.title} style={styles.group}>
        <Text variant="smallStrong" tone="muted">
          {g.title}
        </Text>
        {g.help ? (
          <Text variant="small" tone="muted">
            {g.help}
          </Text>
        ) : null}
        <View style={styles.wrap}>
          {g.tags.map((tag) => (
            <ToggleTag
              key={tag.id}
              label={tag.label}
              selected={selected.includes(tag.id)}
              onPress={() =>
                onChange(
                  selected.includes(tag.id)
                    ? selected.filter((id) => id !== tag.id)
                    : [...selected, tag.id],
                )
              }
            />
          ))}
        </View>
      </View>
    ));
}

/**
 * Screen 5.4: price per person, the all-in preview, refund policy and go/no-go time, as the
 * web's PriceFields. The fee is the API's `serviceFeeBps`, rounded as the web rounds it.
 */
export function PriceFields({
  draft,
  setup,
  onChange,
}: {
  draft: CreateDraft;
  setup: PaymentsSetup;
  onChange: Change;
}) {
  const qc = useQueryClient();
  const payoutsLink = payoutsUrl(config.webUrl);
  const preview = pricePreview(draft.price, setup.serviceFeeBps);
  const unreadable = Number.isNaN(centsFrom(draft.price));
  const decided = goNoGoWhen(draft.date, draft.time, goNoGoHours(draft.goNoGoHoursBefore));
  return (
    <>
      <PlanField
        name="priceCents"
        label={t('pay.priceLabel')}
        help={t('pay.priceHelp')}
        placeholder="0.00"
        value={draft.price}
        onChangeText={(price) => onChange({ price })}
        error={unreadable ? t('errors.event.priceUnreadable') : undefined}
        keyboardType="decimal-pad"
        maxLength={10}
      />
      {preview.paid && (
        <>
          <Card tone="warm">
            <Text variant="bodyStrong" accessibilityLiveRegion="polite">
              {t('pay.pricePreview', {
                allIn: money(preview.allInCents),
                price: money(preview.priceCents),
              })}
            </Text>
          </Card>
          <Choices
            title={t('pay.policyLabel')}
            options={REFUND_POLICIES.map((p) => ({ value: p, label: tDynamic(`pay.policy_${p}`) }))}
            value={draft.refundPolicy}
            onChange={(refundPolicy) => onChange({ refundPolicy })}
          />
          <PlanField
            name="goNoGoHoursBefore"
            label={t('pay.goNoGoLabel')}
            help={
              (decided ? `${t('createPlan.goNoGoDate', { when: decided })} ` : '') +
              t('pay.goNoGoHelp')
            }
            value={draft.goNoGoHoursBefore}
            onChangeText={(v) => onChange({ goNoGoHoursBefore: v.replace(/\D/g, '') })}
            onBlur={() =>
              onChange({ goNoGoHoursBefore: String(goNoGoHours(draft.goNoGoHoursBefore)) })
            }
            keyboardType="number-pad"
            maxLength={3}
          />
          <Text variant="small" tone="muted">
            {t('pay.paidLimits')}
          </Text>
          <Text variant="small" tone="muted">
            {t('pay.lockedAfterPublish')}
          </Text>
          {setup.payoutsReady ? (
            <Text variant="small" tone="muted">
              {t('pay.payoutsActive')}
            </Text>
          ) : (
            <Card tone="warm">
              <Text variant="small">{t('pay.payoutNeeded')}</Text>
              <Button
                tone="secondary"
                label={t('pay.setUpPayouts')}
                disabled={!payoutsLink}
                onPress={async () => {
                  if (!payoutsLink) return;
                  // This tab stays mounted: re-read the payout account on return.
                  await WebBrowser.openBrowserAsync(payoutsLink).catch(() => {});
                  void qc.invalidateQueries({ queryKey: payKeys.account });
                }}
              />
            </Card>
          )}
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[2] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  note: {
    gap: space[1],
    marginVertical: space[2],
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: space[3],
    backgroundColor: colors.note,
    transform: [{ rotate: noteTilt }],
    ...shadows.note,
  },
  noteInput: {
    minHeight: 56,
    paddingHorizontal: 0,
    paddingVertical: space[1],
    borderBottomWidth: 1.5,
    borderBottomColor: colors.onNoteMuted,
    fontFamily: fonts.body,
    fontSize: fontSize.base,
    color: colors.onNote,
    textAlignVertical: 'top',
  },
  noteBy: { color: colors.onNoteMuted },
});
