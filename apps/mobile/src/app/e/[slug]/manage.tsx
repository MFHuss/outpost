import { useQueryClient } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useRef, useState } from 'react';
import { Pressable, Share, StyleSheet, View } from 'react-native';
import { t, tDynamic } from '@outpost/i18n';
import { AttendeeSections } from '@/components/attendee-sections';
import { Button } from '@/components/button';
import { Card, SectionTitle } from '@/components/card';
import { JoinRequests } from '@/components/join-requests';
import { ErrorNotice, Notice } from '@/components/notice';
import { ToggleRow } from '@/components/toggle-row';
import { useSetPhotosAllowed } from '@/lib/recap-api';
import { Screen } from '@/components/screen';
import { SpotsBar, TearOffProvider } from '@/components/spots-bar';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text, type TextTone } from '@/components/text';
import { TextField } from '@/components/text-field';
import { useAnnounceOnIos } from '@/lib/announce';
import { errorKey } from '@/lib/api';
import { config } from '@/lib/config';
import { eventShareUrl } from '@/lib/event-state';
import { eventDay, eventTimes, shortDateTime } from '@/lib/format';
import {
  refreshManaged,
  useCancelEvent,
  useCancelImpact,
  useManage,
  usePublishDraft,
} from '@/lib/manage';
import {
  cancelView,
  eventGone,
  impactQueryFor,
  goNoGoLine,
  isLive,
  isLiveNow,
  manageNotice,
  payoutRows,
  webRows,
  webRowUrl,
  type Line,
} from '@/lib/manage-state';
import { money } from '@/lib/money';
import { paidSpotsMode } from '@/lib/paid-state';
import { isFinal } from '@/lib/payment-words';
import { useEventPayouts } from '@/lib/payments';
import { useEvent, useMe } from '@/lib/queries';
import { colors, space } from '@/lib/theme';

const STATUS_TONE: Record<string, TextTone> = {
  pending: 'default',
  paid: 'success',
  failed: 'danger',
  reversed: 'muted',
};

const say = (l: Line) => t(l.key, l.values);

/**
 * Screens 5.8, 5.9 and 5.11 for the event's host and co-hosts. Requests to join, who is
 * going, the go/no-go line, this event's payouts, publishing a draft, and the host's cancel
 * with its money impact shown first. Everything else the web's manage page does is a row
 * that opens it.
 */
export default function Manage() {
  const router = useRouter();
  const {
    slug,
    published,
    saved,
    error: errorParam,
  } = useLocalSearchParams<{
    slug: string;
    published?: string;
    saved?: string;
    error?: string;
  }>();
  const eventQuery = useEvent(slug);
  const event = eventQuery.data;
  const isHost = event?.viewer.role === 'host';
  const manage = useManage(event?.id, isHost);
  const me = useMe();
  const qc = useQueryClient();

  if (eventQuery.isPending) return <Shell body={<CardSkeletons count={3} />} />;
  // A refetch that finds the event gone drops it, as the event page does.
  if (eventGone(eventQuery.error)) {
    return <Shell body={<EmptyCard message={t('event.notFound')} />} />;
  }
  // Error screens only when nothing loaded: a failed background refetch keeps the page.
  if (eventQuery.isLoadingError || !event) {
    return <Shell body={<ErrorState onRetry={() => void eventQuery.refetch()} />} />;
  }
  // Same as the web: anyone who isn't a host goes to the public page.
  if (!isHost) return <Redirect href={{ pathname: '/e/[slug]', params: { slug } }} />;
  if (manage.isPending || me.isPending) return <Shell body={<CardSkeletons count={3} />} />;
  if (manage.isLoadingError || !manage.data || me.isLoadingError) {
    return (
      <Shell
        body={
          <ErrorState
            onRetry={() => {
              void manage.refetch();
              void me.refetch();
            }}
          />
        }
      />
    );
  }

  const { event: detail, attendees } = manage.data;
  const refresh = () => refreshManaged(qc, event.id, slug);
  // The API says whether this viewer is the event's own host (the one paid), not a co-host.
  const primaryHost = detail.viewer.primaryHost;
  const notice = manageNotice({ published, saved, error: errorParam }, detail);
  // Once it's over the list is who went: on a paid event, the people who paid (OQ-21).
  const ended =
    detail.status === 'completed' ||
    detail.status === 'paid_out' ||
    (isLive(detail.status) && new Date(detail.endsAt) <= new Date());
  // Decided from the end time too: a past event can still say `confirmed`.
  const live = isLiveNow(detail);
  const status = goNoGoLine({ status: detail.status, price: detail.price, spots: detail.spots });
  const rows = webRows(detail)
    .map((row) => ({ row, url: webRowUrl(row.kind, config.webUrl, slug) }))
    .filter((r): r is { row: (typeof r)['row']; url: string } => r.url !== null);

  return (
    <Shell
      refreshing={eventQuery.isRefetching || manage.isRefetching}
      onRefresh={() => void refresh()}
      body={
        <>
          <Notice tone="success" message={notice?.tone === 'success' ? t(notice.key) : null} />
          <Notice
            tone="danger"
            message={notice?.tone === 'danger' ? tDynamic(`errors.api.${notice.code}`) : null}
          />
          <View style={styles.head}>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={detail.title}
              onPress={() => router.push({ pathname: '/e/[slug]', params: { slug } })}
            >
              <Text variant="title">{detail.title}</Text>
            </Pressable>
            <Text tone="muted">
              {eventDay(detail.startsAtLocal, detail.timezone)},{' '}
              {eventTimes(detail.startsAtLocal, detail.endsAtLocal, detail.timezone)}
            </Text>
          </View>

          {detail.status === 'draft' && (
            <PublishDraft
              eventId={detail.id}
              slug={slug}
              // Replaces the "draft saved" or refusal line the create screen sent along.
              onPublished={() => router.setParams({ published: '1', saved: '', error: '' })}
            />
          )}

          {live && (
            <Card>
              <TearOffProvider>
                <SpotsBar
                  spots={detail.spots}
                  mode={paidSpotsMode(detail)}
                  waitlist={!!detail.price}
                />
              </TearOffProvider>
              {status && <Text variant="small">{say(status)}</Text>}
              <Button
                tone="secondary"
                label={t('event.share')}
                onPress={() => {
                  const url = eventShareUrl(config.webUrl, detail);
                  void Share.share({
                    message: `${t('event.shareText', { title: detail.title })} ${url}`,
                    url,
                    title: detail.title,
                  });
                }}
              />
            </Card>
          )}
          {!live && status && <Text variant="small">{say(status)}</Text>}

          <JoinRequests event={detail} requests={manage.data.requests} slug={slug} />

          <AttendeeSections data={manage.data} ended={ended} final={isFinal(detail)} />

          {detail.photos.available && typeof detail.photos.allowed === 'boolean' && (
            <PhotosSwitch
              eventId={detail.id}
              slug={slug}
              allowed={detail.photos.allowed}
              onChanged={() => void refresh()}
            />
          )}

          {detail.price && primaryHost && <PayoutSummary eventId={detail.id} />}

          {rows.length > 0 && (
            <Card title={t('manage.onWebTitle')} body={t('manage.onWebHelp')}>
              {rows.map(({ row, url }) => (
                <Button
                  key={row.kind}
                  tone="secondary"
                  label={say(row.label)}
                  onPress={async () => {
                    // Whatever was done on the website shows here on return. (On Android
                    // this resolves at once; the foreground refetch covers that.)
                    await WebBrowser.openBrowserAsync(url).catch(() => {});
                    void refresh();
                  }}
                />
              ))}
            </Card>
          )}

          {live && (
            <CancelEvent
              eventId={detail.id}
              slug={slug}
              title={detail.title}
              status={detail.status}
              paid={!!detail.price}
              primaryHost={primaryHost}
              going={attendees.length}
              onDone={() => router.replace({ pathname: '/e/[slug]', params: { slug } })}
            />
          )}
        </>
      }
    />
  );
}

/** Publish on a draft, as on the web. Deleting one stays there: see docs/architecture/mobile.md. */
function PublishDraft({
  eventId,
  slug,
  onPublished,
}: {
  eventId: string;
  slug: string;
  onPublished: () => void;
}) {
  const publish = usePublishDraft(eventId, slug);
  // A second tap can land before the button has re-rendered as busy.
  const running = useRef(false);
  const problem = publish.error ? tDynamic(errorKey(publish.error)) : null;
  useAnnounceOnIos(problem);
  return (
    <Card>
      <Text variant="small" tone="muted">
        {t('manage.publishHelp')}
      </Text>
      <Notice tone="danger" message={problem} />
      <Button
        label={t('create.publish')}
        loading={publish.isPending}
        onPress={async () => {
          if (running.current) return;
          running.current = true;
          try {
            await publish.mutateAsync();
            // Not a mutate() callback: the draft card is gone by the time one would run.
            onPublished();
          } catch {
            // Shown above from publish.error.
          } finally {
            running.current = false;
          }
        }}
      />
    </Card>
  );
}

/**
 * The host team's photos switch (ADR 0050). Turning it off hides the photos rather
 * than deleting them, which the line under it says.
 */
function PhotosSwitch({
  eventId,
  slug,
  allowed,
  onChanged,
}: {
  eventId: string;
  slug: string;
  allowed: boolean;
  onChanged: () => void;
}) {
  const set = useSetPhotosAllowed(slug);
  const value = set.isPending && set.variables ? set.variables.allowed : allowed;
  return (
    <Card title={t('recap.title')}>
      <ToggleRow
        label={t('recap.hostSwitch')}
        value={value}
        disabled={set.isPending}
        onChange={(on) => set.mutate({ eventId, allowed: on }, { onSuccess: onChanged })}
      />
      {!value && (
        <Text variant="small" tone="muted">
          {t('recap.hostSwitchOff')}
        </Text>
      )}
      <ErrorNotice error={set.error} />
    </Card>
  );
}

function Shell({
  body,
  refreshing,
  onRefresh,
}: {
  body: React.ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  return (
    <Screen edges={['bottom']} refreshing={refreshing} onRefresh={onRefresh}>
      <Stack.Screen options={{ title: t('manage.title') }} />
      {body}
    </Screen>
  );
}

/** This event's payouts, asked of the API for this event only: its amounts, net of any reversal. */
function PayoutSummary({ eventId }: { eventId: string }) {
  const payouts = useEventPayouts(eventId);
  const summary = payouts.data ? payoutRows(payouts.data, eventId) : null;
  if (summary?.unknown) return null;
  return (
    <View style={styles.block}>
      <SectionTitle>{t('pay.payoutsTitle')}</SectionTitle>
      {payouts.isPending ? (
        <CardSkeletons count={1} />
      ) : payouts.isError ? (
        <ErrorState onRetry={() => void payouts.refetch()} />
      ) : (
        <PayoutRows rows={summary?.rows ?? []} />
      )}
    </View>
  );
}

function PayoutRows({ rows }: { rows: ReturnType<typeof payoutRows>['rows'] }) {
  if (rows.length === 0) return <Text tone="muted">{t('pay.payoutsHistoryEmpty')}</Text>;
  return (
    <>
      {rows.map((p) => (
        <View key={p.id} style={styles.person}>
          <View style={styles.flex}>
            <Text variant="bodyStrong">{tDynamic(`pay.payoutPart_${p.part}`)}</Text>
            <Text variant="small" tone="muted">
              {shortDateTime(p.createdAt)}
            </Text>
          </View>
          <View style={styles.amount}>
            <Text variant="bodyStrong">{money(p.netCents, p.currency)}</Text>
            <Text variant="small" tone={STATUS_TONE[p.status] ?? 'default'}>
              {tDynamic(`pay.payoutStatus_${p.status}`)}
            </Text>
          </View>
        </View>
      ))}
    </>
  );
}

/** Screen 5.11. For a paid event the confirm button waits for the money impact to load. */
function CancelEvent({
  eventId,
  slug,
  title,
  status,
  paid,
  primaryHost,
  going,
  onDone,
}: {
  eventId: string;
  slug: string;
  title: string;
  status: Parameters<typeof cancelView>[0]['status'];
  paid: boolean;
  primaryHost: boolean;
  going: number;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  // When the card was last opened: an impact fetched before that is old and cannot enable Confirm.
  const [openedAt, setOpenedAt] = useState(0);
  const [reason, setReason] = useState('');
  // The API refused the cancel because the refunds changed: the new ones are on the card now.
  const [impactChanged, setImpactChanged] = useState(false);
  const live = isLive(status);
  const impact = useCancelImpact(eventId, open && live && paid && primaryHost);
  const cancel = useCancelEvent(eventId, slug);
  const view = cancelView({
    status,
    paid,
    primaryHost,
    going,
    impact: impactQueryFor({ ...impact, openedAt }),
  });

  if (view.kind === 'none') return null;
  if (view.kind === 'hostOnly') return <Text tone="muted">{t('manage.cancelHostOnly')}</Text>;
  if (!open) {
    return (
      <Button
        tone="quiet"
        label={t('manage.cancelEvent')}
        onPress={() => {
          setOpenedAt(Date.now());
          setImpactChanged(false);
          setOpen(true);
        }}
      />
    );
  }
  const people = view.kind === 'free' || view.kind === 'paid' ? view.going : 0;
  return (
    <Card tone="warm" title={t('manage.cancelTitle', { title })}>
      {people > 0 && <Text tone="muted">{t('manage.cancelBody', { count: people })}</Text>}
      {view.kind === 'impactLoading' && <CardSkeletons count={1} />}
      {view.kind === 'impactFailed' && <ErrorState onRetry={() => void impact.refetch()} />}
      {view.kind === 'paid' && <Text variant="bodyStrong">{say(view.impact)}</Text>}
      {impactChanged && view.kind === 'paid' && (
        <Text variant="smallStrong" accessibilityRole="alert">
          {t('pay.cancelImpactChanged')}
        </Text>
      )}
      <Notice tone="danger" message={cancel.error ? tDynamic(errorKey(cancel.error)) : null} />
      <TextField
        label={t('manage.cancelReasonLabel')}
        value={reason}
        onChangeText={setReason}
        maxLength={500}
        multiline
      />
      <View style={styles.row}>
        <Button
          label={t('manage.cancelConfirm')}
          loading={cancel.isPending}
          disabled={view.kind !== 'free' && view.kind !== 'paid'}
          onPress={() =>
            cancel.mutate(
              // The refunds on the sheet go with the cancel; the API refuses it if they changed.
              { reason, shown: view.kind === 'paid' ? impact.data : undefined },
              {
                onSuccess: (res) => {
                  setImpactChanged('impactChanged' in res);
                  if ('event' in res) onDone();
                },
              },
            )
          }
        />
        <Button tone="secondary" label={t('manage.cancelKeep')} onPress={() => setOpen(false)} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[1] },
  block: { gap: space[3] },
  flex: { flex: 1, gap: 2 },
  person: {
    flexDirection: 'row',
    gap: space[3],
    alignItems: 'center',
    paddingBottom: space[3],
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  amount: { alignItems: 'flex-end' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
