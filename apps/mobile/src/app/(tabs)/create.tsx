import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, AppState, Keyboard, Platform, StyleSheet, View } from 'react-native';
import { t, tDynamic } from '@outpost/i18n';
import {
  centsFrom,
  dayIs,
  EVENT_ARRIVAL_NOTE_MAX,
  EVENT_DESCRIPTION_MAX,
  EVENT_TAGS_MAX,
  EVENT_TITLE_MAX,
  eventUpdateSchema,
  formatWeekDate,
  hostWeek,
  PRIVATE_ADDRESS_MAX,
  shownToAll,
  usedLength,
} from '@outpost/validation';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { FilterChip } from '@/components/chip';
import { ConfirmButton } from '@/components/confirm-button';
import { DateTimeField, openAndroidPicker } from '@/components/date-time-field';
import { Fold } from '@/components/fold';
import {
  At,
  Choices,
  ErrorLine,
  HostNoteField,
  longError,
  PlaceField,
  PlanField,
  PlanFormContext,
  PriceFields,
  TagFields,
  useKeyboardUp,
} from '@/components/plan-fields';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { ToggleRow } from '@/components/toggle-row';
import { WeekStrip } from '@/components/week-strip';
import { useAnnounce, useAnnounceOnIos } from '@/lib/announce';
import { api, errorCode, errorKey, unwrap } from '@/lib/api';
import { config } from '@/lib/config';
import { draftStore } from '@/lib/create-draft';
import {
  changed,
  dateForPicker,
  dateFromPicker,
  DURATIONS,
  durationText,
  emptyDraft,
  foldsWith,
  foldValues,
  inWords,
  hostsNoMore,
  isUntouched,
  paymentsKnown,
  paymentsSetupFrom,
  refusedField,
  REPEATS,
  repeatText,
  savePlan,
  SCREEN_ORDER,
  timeForPicker,
  timeFromPicker,
  timeText,
  toEventInput,
  VISIBILITIES,
  visibilityText,
  type CreateDraft,
  type FormState,
  type Fold as FoldName,
  type SaveCalls,
} from '@/lib/create-event';
import { RequestTimeoutError } from '@/lib/fetch-timeout';
import { firstFormError } from '@/lib/form';
import { payKeys, usePaymentsConfig, usePayoutAccount } from '@/lib/payments';
import {
  keys,
  refreshEventChanged,
  socialKeys,
  useHome,
  useHostedCommunities,
  useMe,
  useTags,
} from '@/lib/queries';
import { sessionMark, sessionStillCurrent } from '@/lib/session';
import { space } from '@/lib/theme';
import { useNow } from '@/lib/use-now';

const calls: Omit<SaveCalls, 'held'> = {
  create: (input) => unwrap(api.POST('/v1/events', { body: input })),
  update: (id, input) =>
    unwrap(
      api.PATCH('/v1/events/{id}', {
        params: { path: { id } },
        // The same fields without `repeat`, which only a new event has.
        body: eventUpdateSchema.parse(input),
      }),
    ),
  publish: (id) => unwrap(api.POST('/v1/events/{id}/publish', { params: { path: { id } } })),
  codeOf: errorCode,
  unanswered: (e) => e instanceof RequestTimeoutError,
};

/**
 * Screens 5.1 to 5.6, "Make a plan": the day, the title and the place, and everything else
 * folded away with its value shown. Cover photos and editing later stay on the web
 * (docs/architecture/mobile.md). What is typed is kept on the phone (lib/create-draft.ts).
 */
export default function Create() {
  const owner = useMe().data?.id;
  // The draft to start from, once the phone has said whether it kept one.
  const [start, setStart] = useState<{
    form: number;
    draft: CreateDraft;
    kept: boolean;
    n: number;
  } | null>(null);
  useEffect(() => {
    if (!owner) return;
    let stale = false;
    void draftStore.load(owner, new Date()).then(({ form, draft }) => {
      if (!stale)
        setStart({
          form,
          draft: draft ?? emptyDraft(),
          kept: !!draft && !isUntouched(draft),
          n: 0,
        });
    });
    return () => {
      stale = true;
    };
  }, [owner]);

  if (!owner || !start) {
    return (
      <Screen edges={[]}>
        <CardSkeletons count={2} />
      </Screen>
    );
  }
  return (
    <PlanForm
      // A new form each time, so parts with state of their own (the place search) start empty too.
      key={start.n}
      form={start.form}
      initial={start.draft}
      kept={start.kept}
      onFinished={() => {
        void draftStore.drop(start.form);
        setStart({ ...start, draft: emptyDraft(), kept: false, n: start.n + 1 });
      }}
    />
  );
}

function PlanForm({
  form,
  initial,
  kept,
  onFinished,
}: {
  /** What lets it write the kept draft (lib/create-draft.ts). */
  form: number;
  initial: CreateDraft;
  /** `initial` was on the phone from before. */
  kept: boolean;
  onFinished: () => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();

  const keyboardUp = useKeyboardUp();
  const me = useMe();
  const home = useHome();
  const now = useNow(() => void home.refetch());
  const tags = useTags();
  const hosted = useHostedCommunities();
  const cfg = usePaymentsConfig();
  const account = usePayoutAccount(!!cfg.data?.enabled);
  const payments = paymentsSetupFrom(cfg.data, account.data);

  const [{ draft, errors, saving }, setForm] = useState<FormState>({
    draft: initial,
    errors: {},
    saving: null,
  });
  // About the whole save, not one field. Gone on the next change.
  const [problem, setProblem] = useState<string | null>(null);
  const [opened, setOpened] = useState<FoldName[]>([]);
  const [goTo, setGoTo] = useState<string | null>(null);
  // Said by the buttons until the next change; the folded part keeps saying who the plan is for.
  const [communityLost, setCommunityLost] = useState(false);
  const isKept = useSyncExternalStore(draftStore.subscribe, draftStore.isKept);
  // A second tap can land before the buttons have re-rendered as busy.
  const running = useRef(false);

  const set = useCallback((change: Partial<CreateDraft>) => {
    setProblem(null);
    setCommunityLost(false);
    setForm((f) => changed(f, change));
  }, []);

  // Kept on the phone: shortly after each change, and at once when the app is left.
  useEffect(() => {
    if (draft !== initial) draftStore.put(form, draft);
  }, [form, draft, initial]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void draftStore.flush();
    });
    return () => sub.remove();
  }, []);

  // "Create event" on a community the person hosts opens this tab with its slug. The id and name
  // come from the API, so no link can put a name of its own here.
  const params = useLocalSearchParams<{ community?: string }>();
  const communities = hosted.data ?? [];
  const [asked, setAsked] = useState<string | null>(null);
  const [seen, setSeen] = useState<string | undefined>(undefined);
  if (params.community !== seen) {
    setSeen(params.community);
    if (params.community) setAsked(params.community);
  }
  const askedFor = communities.find((c) => c.slug === asked);
  if (askedFor && !saving) {
    setAsked(null);
    set({ communityId: askedFor.id });
  }
  useEffect(() => {
    // Cleared once taken, so the same community can be asked for again later.
    if (params.community) router.setParams({ community: undefined });
  }, [params.community, router]);
  const community = communities.find((c) => c.id === draft.communityId);
  // A draft kept or refused after the person stopped hosting: it could never be published as it is.
  if (!saving && hosted.isSuccess && !hosted.isFetching && hostsNoMore(draft, hosted.data)) {
    set({ communityId: null });
    setCommunityLost(true);
  }
  const lostNote = communityLost ? t('createPlan.communityLost') : null;
  useAnnounce(lostNote);
  const notKept = isKept ? null : t('createPlan.notKept');
  useAnnounce(notKept);

  // Without payments a price can't be meant, however it got there. Tags that no longer exist
  // can't be unpicked, so they are left out.
  const known = tags.data && new Set(tags.data.map((tag) => tag.id));
  const plan: CreateDraft = {
    ...draft,
    price: cfg.data && !cfg.data.enabled ? '' : draft.price,
    tagIds: known ? draft.tagIds.filter((id) => known.has(id)) : draft.tagIds,
  };
  const saveReady = paymentsKnown({
    configPending: cfg.isPending,
    configError: cfg.isError,
    enabled: !!cfg.data?.enabled,
    accountPending: account.isPending,
  });

  /** Shows errors where they belong, opens what hides them and goes to the first. */
  function refuse(found: Record<string, string>) {
    const words = inWords(found);
    setForm((f) => ({ ...f, errors: words }));
    setOpened((o) => [...new Set([...o, ...foldsWith(found, plan)])]);
    const first = SCREEN_ORDER.find((field) => words[field]);
    // Next frame: a part that just opened is only there then, and the same field can be gone to again.
    setGoTo(null);
    requestAnimationFrame(() => setGoTo(first ?? null));
    const message = firstFormError(words, SCREEN_ORDER);
    if (message) AccessibilityInfo.announceForAccessibility(message);
  }

  async function save(intent: 'draft' | 'publish') {
    if (running.current) return;
    setProblem(null);
    const input = toEventInput(plan, payments);
    if (!input.ok) {
      refuse(input.errors);
      return;
    }
    running.current = true;
    const mark = sessionMark();
    Keyboard.dismiss();
    setForm((f) => ({ ...f, errors: {}, saving: intent }));
    // On the phone before it is sent, whatever becomes of the request.
    draftStore.put(form, draft);
    await draftStore.flush();
    const result = await savePlan(intent, input.value, draft.saved, {
      ...calls,
      held: (saved) => {
        draftStore.put(form, { ...draft, saved });
        return draftStore.flush();
      },
    });
    running.current = false;
    if (!sessionStillCurrent(mark)) {
      // This screen is gone. If the session ran out, the plan is on the phone for when they are
      // back, with the id of the draft the API holds. If they signed out, nothing is kept.
      if (result.done && result.outcome.published) await draftStore.drop(form);
      return;
    }
    if (result.done) {
      onFinished();
      void refreshEventChanged(qc);
      router.push({
        pathname: '/e/[slug]/manage',
        params: { slug: result.slug, ...result.outcome },
      });
      return;
    }
    setForm((f) => ({ ...f, draft: { ...f.draft, saved: result.saved }, saving: null }));
    if (result.saved !== draft.saved) {
      void refreshEventChanged(qc);
    }
    const code = errorCode(result.error);
    const refused = refusedField(code);
    if (refused) {
      // What the form showed was out of date.
      if (code === 'payout_account_required')
        void qc.invalidateQueries({ queryKey: payKeys.account });
      if (code === 'not_community_host')
        void qc.invalidateQueries({ queryKey: socialKeys.hostedCommunities });
      if (code === 'tag_not_found') void qc.invalidateQueries({ queryKey: keys.tags });
      refuse({ [refused.field]: refused.message });
      return;
    }
    const message = tDynamic(errorKey(result.error));
    setProblem(message);
    AccessibilityInfo.announceForAccessibility(message);
  }

  const week = useMemo(
    () => hostWeek(home.data, now, draft.saved?.id),
    [home.data, now, draft.saved],
  );
  const inWeek = week.days.some((d) => d.date === draft.date);
  const is = dayIs(week, draft.date);
  const day = inWeek ? formatWeekDate(draft.date, { weekday: 'long' }) : '';
  const dayHint =
    is === 'clear'
      ? t('createPlan.dayClear', { day })
      : is
        ? t('createPlan.dayBusy', { day, count: is })
        : null;
  useAnnounceOnIos(dayHint);
  const today = dateForPicker(week.days[0]!.date);
  /** The first date the strip doesn't have. */
  const later = dateForPicker(week.days.at(-1)!.date);
  later.setDate(later.getDate() + 1);

  const values = foldValues(plan, {
    tags: tags.data ?? [],
    community: community?.name ?? null,
    payments,
  });
  const tooManyTags = plan.tagIds.length > EVENT_TAGS_MAX;
  const shown: Record<string, string> = {
    ...errors,
    ...(tooManyTags && { tagIds: t('errors.event.tooManyTags') }),
  };
  const fold = (name: FoldName, title: string) => ({
    title,
    values: values[name],
    error: SCREEN_ORDER.filter((field) => foldsWith({ [field]: '' }, draft).includes(name))
      .map((field) => shown[field])
      .find(Boolean),
    open: opened.includes(name),
    onToggle: () =>
      setOpened((o) => (o.includes(name) ? o.filter((x) => x !== name) : [...o, name])),
  });
  const cents = centsFrom(plan.price);
  const footerError = problem ?? firstFormError(errors, SCREEN_ORDER);
  const keepAddressOut = draft.privateMode ? (
    <Text variant="smallStrong">{t('createPlan.keepAddressOut')}</Text>
  ) : null;

  return (
    <PlanFormContext value={{ errors: shown, goTo, keyboardUp }}>
      <Screen
        edges={[]}
        footer={
          <View style={styles.footerColumn}>
            {/* Read out by announceForAccessibility, so it is not a live region too. */}
            {footerError ? (
              <Text variant="smallStrong" tone="danger">
                {footerError}
              </Text>
            ) : null}
            {footerError && draft.saved ? (
              <Text variant="small" tone="muted">
                {t('createPlan.draftKept')}
              </Text>
            ) : null}
            {[lostNote, notKept].map((note) =>
              note ? (
                <Text key={note} variant="small">
                  {note}
                </Text>
              ) : null,
            )}
            <View style={styles.footer}>
              <Button
                tone="secondary"
                label={t('create.saveDraft')}
                loading={saving === 'draft'}
                disabled={!!saving || !saveReady}
                onPress={() => void save('draft')}
              />
              <View style={styles.flex}>
                <Button
                  block
                  label={t('create.publish')}
                  loading={saving === 'publish'}
                  disabled={!!saving || !saveReady}
                  onPress={() => void save('publish')}
                />
              </View>
            </View>
          </View>
        }
      >
        {/* Nothing can be changed while a save is on its way (`changed`), so nothing takes a tap. */}
        <View pointerEvents={saving ? 'none' : 'auto'} style={styles.form}>
          {kept ? (
            <Card tone="warm">
              <Text variant="small">{t('createPlan.kept')}</Text>
              <ConfirmButton
                label={t('createPlan.startAgain')}
                question={t('createPlan.startAgainSure')}
                confirmLabel={t('createPlan.startAgain')}
                onConfirm={() => {
                  if (!running.current) onFinished();
                }}
              />
            </Card>
          ) : (
            <Text tone="muted">{t('createPlan.intro')}</Text>
          )}

          <View style={styles.section}>
            <Text variant="heading">{t('createPlan.stepDay')}</Text>
            <At field="startsAt">
              <WeekStrip days={week.days} selected={draft.date} onPick={(date) => set({ date })} />
              {draft.date && !inWeek ? (
                <View style={styles.row}>
                  <DateTimeField
                    label={t('create.dateLabel')}
                    mode="date"
                    value={dateForPicker(draft.date)}
                    placeholder={t('create.pickDate')}
                    display={(d) =>
                      formatWeekDate(dateFromPicker(d), {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                      })
                    }
                    minimumDate={today}
                    onChange={(d) => set({ date: dateFromPicker(d) })}
                  />
                </View>
              ) : (
                <View style={styles.end}>
                  <Button
                    tone="quiet"
                    label={t('createPlan.laterDate')}
                    onPress={() => {
                      // iOS has no dialog to open: its own field shows, on the first later date.
                      if (Platform.OS === 'ios') set({ date: dateFromPicker(later) });
                      else
                        openAndroidPicker({
                          value: later,
                          mode: 'date',
                          minimumDate: today,
                          onChange: (d) => set({ date: dateFromPicker(d) }),
                        });
                    }}
                  />
                </View>
              )}
              <ErrorLine field="startsAt" />
              {/* Always there, so TalkBack hears it fill. */}
              <View accessibilityLiveRegion="polite">
                {dayHint ? (
                  <Card tone="warm">
                    <Text variant="small">{dayHint}</Text>
                  </Card>
                ) : null}
              </View>
            </At>
            <Fold {...fold('time', t('createPlan.foldTime'))}>
              <DateTimeField
                label={t('create.timeLabel')}
                mode="time"
                value={timeForPicker(draft.time)}
                placeholder={t('create.pickTime')}
                display={(d) => timeText(timeFromPicker(d))}
                onChange={(d) => set({ time: timeFromPicker(d) })}
              />
              <At field="durationMinutes">
                <Text variant="smallStrong">{t('create.durationLabel')}</Text>
                <View style={styles.wrap}>
                  {DURATIONS.map((m) => (
                    <FilterChip
                      key={m}
                      label={durationText(m)}
                      selected={draft.durationMinutes === m}
                      onPress={() => set({ durationMinutes: m })}
                    />
                  ))}
                </View>
                <ErrorLine field="durationMinutes" />
              </At>
              <At field="repeat">
                <Choices
                  title={t('create.repeatLabel')}
                  options={REPEATS.map((r) => ({ value: r, label: repeatText(r) }))}
                  value={draft.repeat}
                  disabled={!!draft.saved}
                  onChange={(repeat) => set({ repeat })}
                />
                {draft.saved || draft.repeat !== 'none' ? (
                  <Text variant="small" tone="muted">
                    {t(draft.saved ? 'createPlan.repeatFixed' : 'create.repeatHelp')}
                  </Text>
                ) : null}
                <ErrorLine field="repeat" />
              </At>
            </Fold>
          </View>

          <View style={styles.section}>
            <Text variant="heading">{t('createPlan.stepWhat')}</Text>
            <PlanField
              name="title"
              label={t('create.titleLabel')}
              placeholder={t('create.titlePlaceholder')}
              value={draft.title}
              onChangeText={(title) => set({ title })}
              maxLength={EVENT_TITLE_MAX}
            />
            {draft.privateMode ? (
              <>
                <PlanField
                  name="privateAddress"
                  label={t('create.privateAddress')}
                  placeholder={t('create.privateAddressPlaceholder')}
                  help={t('create.privateHelp')}
                  value={draft.privateAddress}
                  onChangeText={(privateAddress) => set({ privateAddress })}
                  autoComplete="off"
                  autoCorrect={false}
                  maxLength={PRIVATE_ADDRESS_MAX}
                />
                <PlaceField
                  key="area"
                  name="privateArea"
                  label={t('create.privateArea')}
                  help={t('create.privateAreaHelp')}
                  value={draft.area}
                  onPick={(area) => set({ area })}
                />
              </>
            ) : (
              <PlaceField
                key="venue"
                name="venueId"
                label={t('create.venueLabel')}
                help={t('create.venueHelp')}
                value={draft.venue}
                onPick={(venue) => set({ venue })}
              />
            )}
            <ToggleRow
              label={t('create.privateToggle')}
              value={draft.privateMode}
              onChange={(privateMode) => set({ privateMode })}
            />
            <Fold {...fold('more', t('createPlan.foldMore'))}>
              <HostNoteField
                value={draft.hostNote}
                by={me.data?.profile?.displayName ?? ''}
                onChange={(hostNote) => set({ hostNote })}
                keepAddressOut={keepAddressOut}
              />
              <PlanField
                name="description"
                label={t('create.descriptionLabel')}
                help={t('create.descriptionHelp')}
                value={draft.description}
                onChangeText={(description) => set({ description })}
                maxLength={EVENT_DESCRIPTION_MAX}
                multiline
              />
              <At field="tagIds">
                <Text variant="smallStrong">{t('create.tagsLabel')}</Text>
                <Text variant="small" tone="muted">
                  {t('create.tagsHelp')}
                </Text>
                <ErrorLine field="tagIds" />
                {tags.isLoadingError ? <ErrorState onRetry={() => void tags.refetch()} /> : null}
                <TagFields
                  tags={tags.data ?? []}
                  selected={plan.tagIds}
                  onChange={(tagIds) => set({ tagIds })}
                />
              </At>
            </Fold>
          </View>

          <Fold {...fold('how', t('createPlan.stepHow'))}>
            <PlanField
              name="arrivalNote"
              label={t('createPlan.arrival')}
              help={[
                t('createPlan.arrivalHelp'),
                t(shownToAll(draft) ? 'createPlan.arrivalForAll' : 'createPlan.arrivalForGoing'),
                t('createPlan.count', {
                  used: usedLength(draft.arrivalNote),
                  max: EVENT_ARRIVAL_NOTE_MAX,
                }),
              ].join(' ')}
              value={draft.arrivalNote}
              onChangeText={(arrivalNote) => set({ arrivalNote })}
              error={longError('arrivalNote', draft.arrivalNote)}
              multiline
            />
            <View style={styles.group}>
              <PlanField
                name="dayPlan"
                label={t('createPlan.dayPlan')}
                help={t('createPlan.dayPlanHelp')}
                value={draft.dayPlan}
                onChangeText={(dayPlan) => set({ dayPlan })}
                error={longError('dayPlan', draft.dayPlan)}
                multiline
              />
              {keepAddressOut}
            </View>
          </Fold>

          <Fold
            {...fold('spots', t(payments ? 'createPlan.stepSpots' : 'createPlan.stepSpotsFree'))}
          >
            <View style={styles.pair}>
              <View style={styles.half}>
                <PlanField
                  name="minSpots"
                  label={t('create.minLabel')}
                  value={draft.minSpots}
                  onChangeText={(v) => set({ minSpots: v.replace(/\D/g, '') })}
                  keyboardType="number-pad"
                  maxLength={3}
                />
              </View>
              <View style={styles.half}>
                <PlanField
                  name="maxSpots"
                  label={t('create.maxLabel')}
                  value={draft.maxSpots}
                  onChangeText={(v) => set({ maxSpots: v.replace(/\D/g, '') })}
                  keyboardType="number-pad"
                  maxLength={3}
                />
              </View>
            </View>
            {/* Nothing while the price can't be read: it is neither free nor a price yet. */}
            {Number.isNaN(cents) ? null : (
              <Text variant="small" tone="muted">
                {cents > 0 ? t('createPlan.spotsHelpPaid') : t('create.spotsHelp')}
              </Text>
            )}
            {cfg.isPending || (cfg.data?.enabled && account.isPending) ? (
              <CardSkeletons count={1} />
            ) : payments ? (
              <PriceFields draft={draft} setup={payments} onChange={set} />
            ) : cfg.isError ? (
              <At field="priceCents">
                <ErrorLine field="priceCents" />
                <ErrorState onRetry={() => void cfg.refetch()} />
                {draft.price ? (
                  <Button
                    tone="quiet"
                    label={t('createPlan.dropPrice')}
                    onPress={() => set({ price: '' })}
                  />
                ) : null}
              </At>
            ) : (
              <Text variant="small" tone="muted">
                {t('pay.paymentsOff')}
              </Text>
            )}
          </Fold>

          <Fold {...fold('who', t('createPlan.stepWho'))}>
            <At field="visibility">
              <Choices
                title={t('create.whoCanJoin')}
                options={VISIBILITIES.map((v) => ({ value: v, ...visibilityText(v) }))}
                value={draft.visibility}
                onChange={(visibility) => set({ visibility })}
              />
              <ErrorLine field="visibility" />
            </At>
            {/* A private address is only ever for the people who are in, so there is no choice. */}
            {draft.privateMode ? null : (
              <Choices
                title={t('create.revealLabel')}
                options={[
                  { value: 'public', label: t('create.revealPublic') },
                  { value: 'after_approval', label: t('create.revealAfter') },
                ]}
                value={draft.locationReveal}
                onChange={(locationReveal) => set({ locationReveal })}
              />
            )}
            <View>
              <ToggleRow
                label={t('event.guestsCanInvite')}
                value={draft.guestsCanInvite}
                onChange={(guestsCanInvite) => set({ guestsCanInvite })}
              />
              <Text variant="small" tone="muted">
                {t('event.guestsCanInviteHelp')}
              </Text>
            </View>
            {communities.length > 0 || draft.communityId ? (
              <At field="communityId">
                <Choices
                  title={t('event.communityLabel')}
                  options={[
                    { value: '', label: t('event.noCommunity') },
                    ...communities.map((c) => ({ value: c.id, label: c.name })),
                    ...(draft.communityId && !community
                      ? [{ value: draft.communityId, label: t('createPlan.communityUnnamed') }]
                      : []),
                  ]}
                  value={draft.communityId ?? ''}
                  onChange={(id) => set({ communityId: id || null })}
                />
                <ErrorLine field="communityId" />
              </At>
            ) : null}
          </Fold>

          {asked && hosted.isLoadingError ? (
            <ErrorState
              message={t('createPlan.communityFailed')}
              onRetry={() => void hosted.refetch()}
            />
          ) : null}

          <View style={styles.group}>
            <Text variant="small" tone="muted">
              {t('createPlan.onWebBody')}
            </Text>
            <Button
              tone="quiet"
              label={t('create.openWeb')}
              onPress={() => void WebBrowser.openBrowserAsync(`${config.webUrl}/create`)}
            />
          </View>
        </View>
      </Screen>
    </PlanFormContext>
  );
}

const styles = StyleSheet.create({
  // As far apart as `Screen` puts them.
  form: { gap: space[6] },
  section: { gap: space[4] },
  group: { gap: space[2] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  row: { flexDirection: 'row' },
  end: { flexDirection: 'row', justifyContent: 'flex-end' },
  // Side by side while there is room for the labels, one under the other at large text.
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space[3] },
  half: { flexGrow: 1, flexBasis: 130 },
  flex: { flex: 1 },
  footerColumn: { gap: space[2] },
  footer: { flexDirection: 'row', gap: space[3], alignItems: 'center' },
});
