import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { MapPin } from 'phosphor-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { EVENT_DESCRIPTION_MAX, EVENT_TAGS_MAX, EVENT_TITLE_MAX } from '@outpost/validation';
import { Button } from '@/components/button';
import { FilterChip, ToggleTag } from '@/components/chip';
import { DateTimeField } from '@/components/date-time-field';
import { Notice } from '@/components/notice';
import { Screen, useRevealWhen } from '@/components/screen';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { CardSkeletons, ErrorState } from '@/components/states';
import { api, ApiRequestError, errorKey, unwrap } from '@/lib/api';
import { config } from '@/lib/config';
import { useAnnounce } from '@/lib/announce';
import { RequestTimeoutError } from '@/lib/fetch-timeout';
import { venueSearchNote } from '@/lib/query-state';
import {
  DURATIONS,
  REFUND_POLICIES,
  emptyDraft,
  goNoGoHours,
  paymentsKnown,
  paymentsSetupFrom,
  payoutsUrl,
  pricePreview,
  toEventInput,
  withPrice,
  type CreateDraft,
  type PaymentsSetup,
} from '@/lib/create-event';
import { firstFormError } from '@/lib/form';
import { money } from '@/lib/money';
import { payKeys, usePaymentsConfig, usePayoutAccount } from '@/lib/payments';
import { refreshEventChanged, useCommunity, useTags } from '@/lib/queries';
import { colors, controlBorder, radius, shadows, space } from '@/lib/theme';

type Venue = Schemas['VenueDto'];

/** The fields of this screen, top to bottom, for choosing which error to show first. */
const SCREEN_ORDER = [
  'title',
  'description',
  'communityId',
  'tagIds',
  'startsAt',
  'venueId',
  'minSpots',
  'maxSpots',
  'visibility',
  'priceCents',
  'goNoGoHoursBefore',
];

const dayLabel = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }).format(d);
const timeLabel = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { hour: 'numeric', minute: '2-digit' }).format(d);

/**
 * Screens 5.1 to 5.6, simplified for the phone: one-off events that anyone or
 * approved people can join. Repeats, invite links, hidden places and editing
 * stay on the web for now (docs/architecture/mobile.md).
 */
export default function Create() {
  const router = useRouter();
  const qc = useQueryClient();
  const tags = useTags();
  const [draft, setDraft] = useState<CreateDraft>(emptyDraft);
  const [dayValue, setDayValue] = useState<Date | null>(null);
  const [timeValue, setTimeValue] = useState<Date | null>(null);
  const [venue, setVenue] = useState<Venue | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<'draft' | 'publish' | null>(null);
  // The first failed check, shown by the pinned buttons because its field may be scrolled out
  // of sight. Cleared on the next edit.
  const [problemState, setProblem] = useState<{
    message: string;
    at: [CreateDraft, Date | null, Date | null, Venue | null];
  } | null>(null);
  const problem =
    problemState &&
    problemState.at[0] === draft &&
    problemState.at[1] === dayValue &&
    problemState.at[2] === timeValue &&
    problemState.at[3] === venue
      ? problemState.message
      : null;
  const set = (change: Partial<CreateDraft>) => setDraft((d) => ({ ...d, ...change }));
  // Bumped when the form resets, so parts that keep their own state (the place search
  // text) start empty too.
  const [formKey, setFormKey] = useState(0);
  // "Create event" on a community the person hosts opens this tab with that community.
  // The link carries only the community's slug; its id and name come from the API, so
  // no link can put a name of its own on the chip.
  const params = useLocalSearchParams<{ community?: string }>();
  const [communitySlug, setCommunitySlug] = useState<string | null>(null);
  const [seenCommunity, setSeenCommunity] = useState<string | undefined>(undefined);
  if (params.community !== seenCommunity) {
    setSeenCommunity(params.community);
    if (params.community) setCommunitySlug(params.community);
  }
  const communityQuery = useCommunity(communitySlug ?? '', !!communitySlug);
  const community = communityQuery.data
    ? { id: communityQuery.data.id, name: communityQuery.data.name }
    : null;
  const communityId = community?.id ?? null;
  // Pick the community once it has loaded (once per community, so a later "no community"
  // choice sticks).
  const [pickedCommunity, setPickedCommunity] = useState<string | null>(null);
  if (communityId && communityId !== pickedCommunity) {
    setPickedCommunity(communityId);
    setDraft((d) => ({ ...d, communityId }));
  }
  // Clear the parameter once taken, so the same community can be chosen again later.
  useEffect(() => {
    if (params.community) router.setParams({ community: undefined });
  }, [params.community, router]);
  // The API decides whether the price section exists (as the web's create page does). The
  // draft is never saved while that is unknown, or a priced event could go out as free.
  const cfg = usePaymentsConfig();
  const account = usePayoutAccount(!!cfg.data?.enabled);
  const payments = paymentsSetupFrom(cfg.data, account.data);
  const saveReady = paymentsKnown({
    configPending: cfg.isPending,
    configError: cfg.isError,
    enabled: !!cfg.data?.enabled,
    accountPending: account.isPending,
  });
  const activityTags = (tags.data ?? []).filter(
    (tag) => tag.category === 'activity' && tag.parentSlug,
  );
  const inclusionTags = (tags.data ?? []).filter((tag) => tag.category === 'inclusion');

  async function save(intent: 'draft' | 'publish') {
    const input = toEventInput(draft, payments);
    if (!input.ok) {
      const shown = Object.fromEntries(
        Object.entries(input.errors).map(([k, v]) => [k, tDynamic(v)]),
      );
      setErrors(shown);
      setError(null);
      // The field with the error can be scrolled out of sight behind the pinned button.
      const first = firstFormError(shown, SCREEN_ORDER);
      setProblem(first ? { message: first, at: [draft, dayValue, timeValue, venue] } : null);
      if (first) AccessibilityInfo.announceForAccessibility(first);
      return;
    }
    setProblem(null);
    setErrors({});
    setError(null);
    setPending(intent);
    try {
      const created = await unwrap(api.POST('/v1/events', { body: input.value }));
      // The draft now exists, so whatever happens next the form is done: a second tap must
      // never create a second event. As the web does, a failed publish sends the host to the
      // draft with the reason (here the manage screen, where they can publish it again).
      let publishError: string | null = null;
      // No answer in time: it may have published, so claim neither; manage shows the real status.
      let publishUnknown = false;
      if (intent === 'publish') {
        try {
          await unwrap(
            api.POST('/v1/events/{id}/publish', { params: { path: { id: created.id } } }),
          );
        } catch (e) {
          if (e instanceof RequestTimeoutError) publishUnknown = true;
          else publishError = (e instanceof ApiRequestError && e.code) || 'unknown';
        }
      }
      await refreshEventChanged(qc);
      setDraft(emptyDraft());
      setDayValue(null);
      setTimeValue(null);
      setVenue(null);
      setCommunitySlug(null);
      setPickedCommunity(null);
      setFormKey((k) => k + 1);
      router.push({
        pathname: '/e/[slug]/manage',
        params: {
          slug: created.slug,
          ...(publishUnknown
            ? {}
            : publishError
              ? { error: publishError }
              : intent === 'publish'
                ? { published: '1' }
                : { saved: 'draft' }),
        },
      });
    } catch (e) {
      setError(tDynamic(errorKey(e)));
    } finally {
      setPending(null);
    }
  }

  const toggleTag = (id: string) =>
    set({
      tagIds: draft.tagIds.includes(id)
        ? draft.tagIds.filter((x) => x !== id)
        : [...draft.tagIds, id].slice(0, EVENT_TAGS_MAX),
    });

  return (
    <Screen
      edges={[]}
      footer={
        <View style={styles.footerColumn}>
          {/* Read out by announceForAccessibility in save(), so it is not a live region too. */}
          {problem ? (
            <Text variant="smallStrong" tone="danger">
              {problem}
            </Text>
          ) : null}
          <View style={styles.footer}>
            <Button
              tone="secondary"
              label={t('create.saveDraft')}
              loading={pending === 'draft'}
              disabled={!!pending || !saveReady}
              onPress={() => save('draft')}
            />
            <View style={styles.flex}>
              <Button
                block
                label={t('create.publish')}
                loading={pending === 'publish'}
                disabled={!!pending || !saveReady}
                onPress={() => save('publish')}
              />
            </View>
          </View>
        </View>
      }
    >
      <Notice tone="danger" message={error} />

      <Section title={t('create.basics')}>
        <TextField
          label={t('create.titleLabel')}
          placeholder={t('create.titlePlaceholder')}
          value={draft.title}
          onChangeText={(title) => set({ title })}
          error={errors.title}
          maxLength={EVENT_TITLE_MAX}
        />
        <TextField
          label={t('create.descriptionLabel')}
          help={t('create.descriptionHelp')}
          value={draft.description}
          onChangeText={(description) => set({ description })}
          error={errors.description}
          maxLength={EVENT_DESCRIPTION_MAX}
          multiline
        />
        {community && (
          <View style={styles.group}>
            <Text variant="smallStrong">{t('event.communityLabel')}</Text>
            <View style={styles.wrap}>
              <FilterChip
                label={community.name}
                selected={draft.communityId === community.id}
                onPress={() => set({ communityId: community.id })}
              />
              <FilterChip
                label={t('event.noCommunity')}
                selected={draft.communityId === null}
                onPress={() => set({ communityId: null })}
              />
            </View>
            {errors.communityId ? (
              <Text variant="small" tone="danger">
                {errors.communityId}
              </Text>
            ) : null}
          </View>
        )}
        {(activityTags.length > 0 || inclusionTags.length > 0) && (
          <View style={styles.group}>
            <Text variant="smallStrong">{t('create.tagsLabel')}</Text>
            <Text variant="small" tone="muted">
              {t('create.tagsHelp')}
            </Text>
            {errors.tagIds ? (
              <Text variant="smallStrong" tone="danger">
                {errors.tagIds}
              </Text>
            ) : null}
            <Text variant="smallStrong" tone="muted">
              {t('create.tagGroupActivity')}
            </Text>
            <View style={styles.wrap}>
              {activityTags.map((tag) => (
                <ToggleTag
                  key={tag.id}
                  label={tag.label}
                  selected={draft.tagIds.includes(tag.id)}
                  onPress={() => toggleTag(tag.id)}
                />
              ))}
            </View>
            <Text variant="smallStrong" tone="muted">
              {t('create.tagGroupInclusion')}
            </Text>
            <View style={styles.wrap}>
              {inclusionTags.map((tag) => (
                <ToggleTag
                  key={tag.id}
                  label={tag.label}
                  selected={draft.tagIds.includes(tag.id)}
                  onPress={() => toggleTag(tag.id)}
                />
              ))}
            </View>
          </View>
        )}
      </Section>

      <Section title={t('create.whenWhere')}>
        <View style={styles.row}>
          <DateTimeField
            label={t('create.dateLabel')}
            mode="date"
            value={dayValue}
            placeholder={t('create.pickDate')}
            display={dayLabel}
            minimumDate={new Date()}
            error={errors.startsAt}
            onChange={(d) => {
              setDayValue(d);
              set({ day: { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() } });
            }}
          />
          <DateTimeField
            label={t('create.timeLabel')}
            mode="time"
            value={timeValue}
            placeholder={t('create.pickTime')}
            display={timeLabel}
            onChange={(d) => {
              setTimeValue(d);
              set({ time: { hour: d.getHours(), minute: d.getMinutes() } });
            }}
          />
        </View>
        <View style={styles.group}>
          <Text variant="smallStrong">{t('create.durationLabel')}</Text>
          <View style={styles.wrap}>
            {DURATIONS.map((m) => (
              <FilterChip
                key={m}
                label={
                  m % 60 === 0
                    ? t('create.duration', { count: m / 60 })
                    : t('create.durationMinutes', { count: m })
                }
                selected={draft.durationMinutes === m}
                onPress={() => set({ durationMinutes: m })}
              />
            ))}
          </View>
        </View>
        <VenueSearch
          key={formKey}
          venue={venue}
          error={errors.venueId}
          onPick={(v) => {
            setVenue(v);
            set({ venueId: v?.id ?? null });
          }}
        />
      </Section>

      <Section title={t('create.spots')}>
        <View style={styles.row}>
          <View style={styles.flex}>
            <TextField
              label={t('create.minLabel')}
              value={draft.minSpots}
              onChangeText={(v) => set({ minSpots: v.replace(/\D/g, '') })}
              error={errors.minSpots}
              keyboardType="number-pad"
              maxLength={3}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label={t('create.maxLabel')}
              value={draft.maxSpots}
              onChangeText={(v) => set({ maxSpots: v.replace(/\D/g, '') })}
              error={errors.maxSpots}
              keyboardType="number-pad"
              maxLength={3}
            />
          </View>
        </View>
        <Text variant="small" tone="muted">
          {t('create.spotsHelp')}
        </Text>
      </Section>

      <Section title={t('pay.createTitle')}>
        {cfg.isPending || (cfg.data?.enabled && account.isPending) ? (
          <CardSkeletons count={1} />
        ) : cfg.isError ? (
          <ErrorState onRetry={() => void cfg.refetch()} />
        ) : payments ? (
          <PriceFields
            draft={draft}
            setup={payments}
            errors={errors}
            onPrice={(price) => setDraft((d) => withPrice(d, price))}
            onChange={set}
          />
        ) : (
          <Text variant="small" tone="muted">
            {t('pay.paymentsOff')}
          </Text>
        )}
      </Section>

      <Section title={t('create.whoCanJoin')}>
        {errors.visibility ? (
          <Text variant="smallStrong" tone="danger">
            {errors.visibility}
          </Text>
        ) : null}
        {(['open', 'approval'] as const).map((v) => (
          <Pressable
            key={v}
            accessibilityRole="radio"
            accessibilityState={{ checked: draft.visibility === v }}
            onPress={() => set({ visibility: v })}
            style={[styles.option, draft.visibility === v && styles.optionOn]}
          >
            <Text variant="bodyStrong">
              {v === 'open' ? t('create.visibilityOpen') : t('create.visibilityApproval')}
            </Text>
            <Text variant="small" tone="muted">
              {v === 'open' ? t('create.visibilityOpenHelp') : t('create.visibilityApprovalHelp')}
            </Text>
          </Pressable>
        ))}
      </Section>

      <View style={styles.web}>
        <Text variant="subheading">{t('create.onWebTitle')}</Text>
        <Text variant="small" tone="muted">
          {t('create.onWebBody')}
        </Text>
        <Button
          tone="secondary"
          label={t('create.openWeb')}
          onPress={() => void WebBrowser.openBrowserAsync(`${config.webUrl}/create`)}
        />
      </View>
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="heading">{title}</Text>
      {children}
    </View>
  );
}

/**
 * Screen 5.4: price per person, the all-in preview, refund policy and go/no-go time, as the
 * web's PriceSection. The fee is the API's `serviceFeeBps`, rounded as the web rounds it.
 */
function PriceFields({
  draft,
  setup,
  errors,
  onPrice,
  onChange,
}: {
  draft: CreateDraft;
  setup: PaymentsSetup;
  errors: Record<string, string>;
  onPrice: (price: string) => void;
  onChange: (change: Partial<CreateDraft>) => void;
}) {
  const qc = useQueryClient();
  const payoutsLink = payoutsUrl(config.webUrl);
  const preview = pricePreview(draft.price, setup.serviceFeeBps);
  return (
    <>
      <TextField
        label={t('pay.priceLabel')}
        help={t('pay.priceHelp')}
        placeholder="0.00"
        value={draft.price}
        onChangeText={onPrice}
        error={errors.priceCents}
        keyboardType="decimal-pad"
        maxLength={10}
      />
      {preview.paid && (
        <>
          <Text variant="bodyStrong" accessibilityLiveRegion="polite">
            {t('pay.pricePreview', {
              allIn: money(preview.allInCents),
              price: money(preview.priceCents),
            })}
          </Text>
          <View style={styles.group}>
            <Text variant="smallStrong">{t('pay.policyLabel')}</Text>
            {REFUND_POLICIES.map((p) => (
              <Pressable
                key={p}
                accessibilityRole="radio"
                accessibilityState={{ checked: draft.refundPolicy === p }}
                onPress={() => onChange({ refundPolicy: p })}
                style={[styles.option, draft.refundPolicy === p && styles.optionOn]}
              >
                <Text variant="bodyStrong">{tDynamic(`pay.policy_${p}`)}</Text>
              </Pressable>
            ))}
          </View>
          <TextField
            label={t('pay.goNoGoLabel')}
            help={t('pay.goNoGoHelp')}
            value={draft.goNoGoHours}
            onChangeText={(v) => onChange({ goNoGoHours: v.replace(/\D/g, '') })}
            onBlur={() => onChange({ goNoGoHours: String(goNoGoHours(draft.goNoGoHours)) })}
            error={errors.goNoGoHoursBefore}
            keyboardType="number-pad"
            maxLength={3}
          />
          <Text variant="small" tone="muted">
            {t('pay.paidLimits')}
          </Text>
          {!setup.payoutsReady && (
            <View style={styles.note}>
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
            </View>
          )}
        </>
      )}
    </>
  );
}

/** Screen 5.2 place search. The API searches Google Places once its key is set (seed venues locally). */
function VenueSearch({
  venue,
  error,
  onPick,
}: {
  venue: Venue | null;
  error?: string;
  onPick: (v: Venue | null) => void;
}) {
  const [query, setQuery] = useState(venue?.name ?? '');
  const [results, setResults] = useState<Schemas['PlaceCandidateDto'][]>([]);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const searching = query.trim().length >= 2 && query !== venue?.name;
  const note = venueSearchNote({ searching, loading, failed, count: results.length });
  useAnnounce(note === 'create.venueSearchFailed' ? t(note) : null);

  useEffect(() => {
    if (!searching) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const found = await unwrap(
          api.GET('/v1/venues/search', { params: { query: { q: query.trim() } } }),
        );
        if (!cancelled) {
          setResults(found);
          setFailed(false);
        }
      } catch {
        if (!cancelled) {
          setResults([]);
          setFailed(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      // A search cut short never gets to clear its own spinner.
      setLoading(false);
    };
  }, [query, searching]);

  async function pick(placeId: string, name: string) {
    setPicking(true);
    setPickError(null);
    try {
      const v = await unwrap(api.POST('/v1/venues', { body: { placeId } }));
      setQuery(v.name || name);
      onPick(v);
    } catch (e) {
      setPickError(tDynamic(errorKey(e)));
    } finally {
      setPicking(false);
    }
  }

  const showing = searching && results.length > 0;
  const root = useRevealWhen(showing);

  return (
    <View ref={root} style={styles.group}>
      <TextField
        label={t('create.venueLabel')}
        placeholder={t('create.venuePlaceholder')}
        help={venue ? undefined : t('create.venueHelp')}
        value={query}
        onChangeText={(v) => {
          setQuery(v);
          if (venue && v !== venue.name) onPick(null);
        }}
        error={error}
        autoCorrect={false}
      />
      {venue && (
        <View style={styles.inline}>
          <MapPin size={16} weight="fill" color={colors.accent} />
          <Text variant="small" tone="muted">
            {venue.address}
          </Text>
        </View>
      )}
      {(loading || picking) && <ActivityIndicator color={colors.accent} />}
      {note && (
        <Text variant="small" tone="muted">
          {t(note)}
        </Text>
      )}
      <Notice tone="danger" message={pickError} />
      {showing && (
        <View style={styles.results}>
          {results.map((r) => (
            <Pressable
              key={r.placeId}
              accessibilityRole="button"
              onPress={() => void pick(r.placeId, r.name)}
              style={({ pressed }) => [
                styles.result,
                pressed && { backgroundColor: colors.surfaceMuted },
              ]}
            >
              <Text variant="bodyStrong">{r.name}</Text>
              <Text variant="small" tone="muted">
                {r.address}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[4] },
  group: { gap: space[2] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  row: { flexDirection: 'row', gap: space[3] },
  flex: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space[1] },
  footerColumn: { gap: space[2] },
  footer: { flexDirection: 'row', gap: space[3], alignItems: 'center' },
  option: {
    gap: space[1],
    padding: space[4],
    borderRadius: radius.md,
    borderWidth: controlBorder,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceRaised,
  },
  optionOn: { borderColor: colors.accent, backgroundColor: colors.accentSurface },
  results: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceRaised,
    overflow: 'hidden',
    ...shadows.raised,
  },
  result: { padding: space[3], gap: 2 },
  note: {
    gap: space[2],
    padding: space[4],
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
  web: {
    gap: space[3],
    padding: space[5],
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
