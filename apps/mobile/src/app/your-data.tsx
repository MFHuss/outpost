import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ConfirmButton } from '@/components/confirm-button';
import { ErrorNotice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { ToggleRow } from '@/components/toggle-row';
import { exportDate, exportScreen, type ExportScreen } from '@/lib/data-export';
import { useDataExport, useDataExportActions } from '@/lib/data-export-api';
import { space } from '@/lib/theme';

/**
 * Screen 9.10 (ADR 0051), the app's own version of the web page. What the file holds and
 * leaves out comes from the API, in the file's own sentences. The download asks the API for
 * a 60-second link and opens it in the in-app browser, which saves the file (it is sent as
 * an attachment); the link is never shown or kept.
 */
export default function YourData() {
  const [openedAt] = useState(() => Date.now());
  const state = useDataExport(openedAt);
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
          <Panel screen={screen} privateAddressCount={s.privateAddressCount} actions={actions} />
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
}: {
  screen: Exclude<ExportScreen, { kind: 'unavailable' }>;
  privateAddressCount: number;
  actions: ReturnType<typeof useDataExportActions>;
}) {
  const [addresses, setAddresses] = useState(false);
  const { request, download, remove } = actions;

  if (screen.kind === 'building') return <Text>{t('yourData.building')}</Text>;

  if (screen.kind === 'ready') {
    return (
      <View style={styles.block}>
        <Text variant="heading">{t('yourData.readyTitle')}</Text>
        <Text>{t('yourData.readyUntil', { date: exportDate(screen.expiresAt) })}</Text>
        {screen.counts && (
          <Text variant="small" tone="muted">
            {t('yourData.readyCounts', screen.counts)}
          </Text>
        )}
        <View style={styles.row}>
          <Button
            label={t('yourData.downloadHtml')}
            loading={download.isPending && download.variables === 'html'}
            onPress={() => download.mutate('html')}
          />
          <Button
            tone="secondary"
            label={t('yourData.downloadJson')}
            loading={download.isPending && download.variables === 'json'}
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
      {screen.last === 'failed' && <Text tone="danger">{t('yourData.failed')}</Text>}
      {screen.last === 'expired' && screen.expiredOn && (
        <Text variant="small" tone="muted">
          {t('yourData.expired', { date: exportDate(screen.expiredOn) })}
        </Text>
      )}
      {screen.askAgainAfter ? (
        <Text variant="small" tone="muted">
          {t('yourData.oneADay')}{' '}
          {t('yourData.nextAllowed', { date: exportDate(screen.askAgainAfter) })}
        </Text>
      ) : (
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
