import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ConfirmButton } from '@/components/confirm-button';
import { ErrorNotice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { ToggleRow } from '@/components/toggle-row';
import {
  exportDate,
  exportScreen,
  idleLines,
  POLL_FOR_MS,
  readyAnnouncement,
  type ExportScreen,
} from '@/lib/data-export';
import { useDataExport, useDataExportActions } from '@/lib/data-export-api';
import { space } from '@/lib/theme';

/**
 * Screen 9.10 (ADR 0051), the app's own version of the web page. What the file holds and
 * leaves out comes from the API, in the file's own sentences. The download asks the API for
 * a 60-second link and opens it in the in-app browser, which saves the file (it is sent as
 * an attachment); the link is never shown or kept.
 */
export default function YourData() {
  // Polling runs for 5 minutes from the request; "Check again" starts another 5.
  const [checkedAt, setCheckedAt] = useState(0);
  const state = useDataExport(checkedAt);
  const actions = useDataExportActions();

  const body = () => {
    if (state.isPending) return <CardSkeletons count={2} />;
    if (state.isError) return <ErrorState onRetry={() => void state.refetch()} />;
    const s = state.data;
    const screen = exportScreen(s);
    if (screen.kind === 'unavailable') return <Text tone="muted">{t('yourData.unavailable')}</Text>;
    return (
      <>
        <Card>
          <Text>{t('yourData.intro')}</Text>
          <Text variant="small" tone="muted">
            {t('yourData.twoFiles')}
          </Text>
          <Panel
            screen={screen}
            privateAddressCount={s.privateAddressCount}
            actions={actions}
            checkedAt={checkedAt}
            onCheckAgain={() => {
              setCheckedAt(Date.now());
              void state.refetch();
            }}
          />
        </Card>
        <Card title={t('yourData.inFile')}>
          {s.contents.sections.map((section) => (
            <Text key={section}>{section}</Text>
          ))}
          <Text variant="small" tone="muted">
            {t('yourData.othersNote')}
          </Text>
        </Card>
        <Card title={t('yourData.notInFile')}>
          {s.contents.notIncluded.map((note) => (
            <Text key={note} variant="small">
              {note}
            </Text>
          ))}
        </Card>
      </>
    );
  };

  return (
    <Screen
      edges={['bottom']}
      refreshing={state.isRefetching}
      onRefresh={() => void state.refetch()}
    >
      <Stack.Screen options={{ title: t('yourData.title') }} />
      <Text variant="title">{t('yourData.title')}</Text>
      {body()}
    </Screen>
  );
}

function Panel({
  screen,
  privateAddressCount,
  actions,
  checkedAt,
  onCheckAgain,
}: {
  screen: Exclude<ExportScreen, { kind: 'unavailable' }>;
  privateAddressCount: number;
  actions: ReturnType<typeof useDataExportActions>;
  checkedAt: number;
  onCheckAgain: () => void;
}) {
  const [addresses, setAddresses] = useState(false);
  const [sawBuilding, setSawBuilding] = useState(false);
  // Which request-and-check pair polling has stopped for (set by a timer, so the screen
  // shows "Check again" even when the last answer changed nothing).
  const [stoppedFor, setStoppedFor] = useState('');
  const { request, download, remove } = actions;

  if (screen.kind === 'building' && !sawBuilding) setSawBuilding(true);

  // Once, when the copy turns ready here. Android reads the live region below; iOS has no
  // live regions, so it is told directly.
  const announced = readyAnnouncement(screen.kind, sawBuilding);
  const last = useRef('');
  useEffect(() => {
    if (Platform.OS === 'ios' && announced && announced !== last.current) {
      AccessibilityInfo.announceForAccessibility(announced);
    }
    last.current = announced;
  }, [announced]);

  // Polling stops 5 minutes after the request; re-render then so "Check again" shows up
  // even when the last answer changed nothing.
  const requestedAt = screen.kind === 'building' ? screen.requestedAt : null;
  const pollKey = `${requestedAt}|${checkedAt}`;
  useEffect(() => {
    if (!requestedAt) return;
    const from = Math.max(new Date(requestedAt).getTime(), checkedAt);
    const wait = from + POLL_FOR_MS - Date.now();
    const id = setTimeout(() => setStoppedFor(pollKey), Math.max(wait, 0));
    return () => clearTimeout(id);
  }, [requestedAt, checkedAt, pollKey]);

  if (screen.kind === 'building') {
    return (
      <View style={styles.block}>
        <Text accessibilityLiveRegion="polite">{t('yourData.building')}</Text>
        {stoppedFor === pollKey && (
          <View style={styles.row}>
            <Button tone="secondary" label={t('yourData.checkAgain')} onPress={onCheckAgain} />
          </View>
        )}
      </View>
    );
  }

  if (screen.kind === 'ready') {
    // While the in-app browser is open (the mutation waits for it to close), neither button
    // works: a second tap would fetch another link and fail.
    const busy = download.isPending;
    return (
      <View style={styles.block}>
        <Text variant="heading" accessibilityLiveRegion="polite">
          {t('yourData.readyTitle')}
        </Text>
        <Text>{t('yourData.readyUntil', { date: exportDate(screen.expiresAt) })}</Text>
        <Text variant="small" tone="muted">
          {screen.includeAddresses
            ? t('yourData.readyWithAddresses')
            : t('yourData.readyWithoutAddresses')}
        </Text>
        {screen.counts && (
          <Text variant="small" tone="muted">
            {t('yourData.readyCounts', screen.counts)}
          </Text>
        )}
        <View style={styles.row}>
          <Button
            label={t('yourData.downloadHtml')}
            loading={busy && download.variables === 'html'}
            disabled={busy}
            onPress={() => download.mutate('html')}
          />
          <Button
            tone="secondary"
            label={t('yourData.downloadJson')}
            loading={busy && download.variables === 'json'}
            disabled={busy}
            onPress={() => download.mutate('json')}
          />
        </View>
        <Text variant="small" tone="muted">
          {t('yourData.linkNote')}
        </Text>
        <ErrorNotice error={download.error} />
        <Text variant="bodyStrong">{t('yourData.keepSafe')}</Text>
        <ErrorNotice error={remove.error} />
        <ConfirmButton
          tone="quiet"
          label={t('yourData.delete')}
          question={
            screen.askAgainAfter
              ? t('yourData.deleteConfirm', { date: exportDate(screen.askAgainAfter) })
              : t('yourData.deleteConfirmAnyTime')
          }
          confirmLabel={t('yourData.delete')}
          loading={remove.isPending}
          onConfirm={() => remove.mutate()}
        />
      </View>
    );
  }

  return (
    <View style={styles.block}>
      {idleLines(screen).map((line) => (
        <Text
          key={line.key}
          variant="small"
          tone={
            line.key === 'yourData.failed' || line.key === 'yourData.failedWait'
              ? 'danger'
              : 'muted'
          }
        >
          {t(line.key, line.date ? { date: exportDate(line.date) } : undefined)}
        </Text>
      ))}
      {!screen.askAgainAfter && (
        <>
          {privateAddressCount > 0 && (
            <>
              <ToggleRow
                label={t('yourData.includeAddresses', { count: privateAddressCount })}
                value={addresses}
                onChange={setAddresses}
              />
              <Text variant="small" tone="muted">
                {t('yourData.includeAddressesHelp')}
              </Text>
            </>
          )}
          <ErrorNotice error={request.error} />
          <Button
            label={t('yourData.request')}
            loading={request.isPending}
            onPress={() => request.mutate(addresses)}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[3] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
});
