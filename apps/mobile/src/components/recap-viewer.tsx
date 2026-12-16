import { CaretLeft, CaretRight, X } from 'phosphor-react-native';
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '@outpost/i18n';
import { deleteRecap, takeMeOut, useRecapAction } from '@/lib/recap-api';
import {
  audienceLine,
  creditLine,
  PHOTO_REPORT_REASONS,
  removeConfirm,
  stateLine,
  takeDownConfirm,
  takeDownResultLine,
  type Recap,
} from '@/lib/recap-state';
import { colors, radius, space, tapTarget } from '@/lib/theme';
import { Button } from './button';
import { ErrorNotice, Notice } from './notice';
import { RecapImage } from './recap-tile';
import { ReportSheet } from './report-sheet';
import { Text } from './text';

type Asking = 'takeDown' | 'remove' | null;

/**
 * One photo at a time, over the whole screen, with what this viewer may do to it:
 * "I'm in this photo", delete (your own) or remove (the host team), and report.
 * Every action asks first and then says what really happened.
 */
export function RecapViewer({
  items,
  index,
  title,
  failed,
  onError,
  onIndex,
  onClose,
}: {
  items: Recap[];
  index: number | null;
  title: string;
  failed: (recapId: string) => boolean;
  onError: (recapId: string) => void;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  // What is being asked, for which photo: moving to another photo asks nothing.
  const [askingFor, setAskingFor] = useState<{ id: string; kind: Asking } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const takeDown = useRecapAction(takeMeOut);
  const remove = useRecapAction(deleteRecap);

  const open = index !== null && items.length > 0;
  const at = open ? Math.min(index, items.length - 1) : 0;
  const recap = open ? items[at] : undefined;

  const asking = recap && askingFor?.id === recap.id ? askingFor.kind : null;
  const setAsking = (kind: Asking) => setAskingFor(recap && kind ? { id: recap.id, kind } : null);
  // Errors belong to the photo they happened on.
  const takeDownError = recap && takeDown.variables === recap.id ? takeDown.error : null;
  const removeError = recap && remove.variables === recap.id ? remove.error : null;

  const close = () => {
    setDone(null);
    onClose();
  };

  // After a take-down or removal the photo may leave the list: keep the result on screen.
  if (!recap) {
    return (
      <Modal visible={index !== null} animationType="fade" onRequestClose={close}>
        <SafeAreaView style={styles.safe}>
          <View style={styles.content}>
            {done ? <Notice tone="success" message={done} /> : null}
            <Button label={t('recap.close')} onPress={close} />
          </View>
        </SafeAreaView>
      </Modal>
    );
  }

  const confirm = takeDownConfirm(recap.takeDown);
  const removal = removeConfirm(recap);
  const state = stateLine(recap);
  const credit = creditLine(recap);
  const audience = audienceLine(recap);

  return (
    <Modal visible animationType="fade" onRequestClose={close}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.bar}>
          <IconButton label={t('recap.close')} onPress={close}>
            <X size={24} color={colors.onInverse} />
          </IconButton>
          <Text variant="smallStrong" style={styles.onDark} accessibilityRole="header">
            {t('recap.viewer', { index: at + 1, count: items.length })}
          </Text>
          <View style={styles.spacer} />
        </View>

        <View style={styles.photo}>
          <RecapImage
            recap={recap}
            title={title}
            fit="contain"
            failed={failed(recap.id)}
            onError={onError}
          />
          {at > 0 && (
            <View style={[styles.side, styles.left]}>
              <IconButton label={t('recap.previous')} onPress={() => onIndex(at - 1)}>
                <CaretLeft size={24} color={colors.onInverse} />
              </IconButton>
            </View>
          )}
          {at < items.length - 1 && (
            <View style={[styles.side, styles.right]}>
              <IconButton label={t('recap.next')} onPress={() => onIndex(at + 1)}>
                <CaretRight size={24} color={colors.onInverse} />
              </IconButton>
            </View>
          )}
        </View>

        <ScrollView style={styles.panel} contentContainerStyle={styles.content}>
          <Text variant="bodyStrong">{t(credit.key, credit.values)}</Text>
          {state && <Text>{t(state.key)}</Text>}
          {audience && (
            <Text variant="small" tone="muted">
              {t(audience.key, audience.values)}
            </Text>
          )}
          {done ? <Notice tone="success" message={done} /> : null}

          {asking === 'takeDown' && confirm ? (
            <View style={styles.ask} accessibilityRole="alert">
              <Text variant="small">{t(confirm.question)}</Text>
              <View style={styles.row}>
                <Button
                  tone="secondary"
                  label={t(confirm.yes)}
                  loading={takeDown.isPending}
                  onPress={() =>
                    takeDown.mutate(recap.id, {
                      onSuccess: (r) => {
                        setAsking(null);
                        setDone(t(takeDownResultLine(r.result)));
                      },
                    })
                  }
                />
                <Button tone="quiet" label={t(confirm.no)} onPress={() => setAsking(null)} />
              </View>
              <ErrorNotice error={takeDownError} />
            </View>
          ) : asking === 'remove' && removal ? (
            <View style={styles.ask} accessibilityRole="alert">
              <Text variant="small">{t(removal.question)}</Text>
              <View style={styles.row}>
                <Button
                  tone="secondary"
                  label={t(removal.yes)}
                  loading={remove.isPending}
                  onPress={() =>
                    remove.mutate(recap.id, {
                      onSuccess: () => {
                        setAsking(null);
                        setDone(t(removal.done));
                      },
                    })
                  }
                />
                <Button tone="quiet" label={t('common.cancel')} onPress={() => setAsking(null)} />
              </View>
              <ErrorNotice error={removeError} />
            </View>
          ) : (
            <View style={styles.row}>
              {confirm && (
                <Button
                  tone="secondary"
                  label={t('recap.takeMeOut')}
                  onPress={() => {
                    setDone(null);
                    setAsking('takeDown');
                  }}
                />
              )}
              {removal && (
                <Button
                  tone="secondary"
                  label={t(removal.label)}
                  onPress={() => {
                    setDone(null);
                    setAsking('remove');
                  }}
                />
              )}
              {recap.canReport && (
                <Button
                  tone="quiet"
                  label={t('recap.reportPhoto')}
                  onPress={() => setReporting(true)}
                />
              )}
            </View>
          )}
        </ScrollView>
        <ReportSheet
          visible={reporting}
          target={{ type: 'recap', id: recap.id }}
          reasons={PHOTO_REPORT_REASONS}
          onClose={() => setReporting(false)}
        />
      </SafeAreaView>
    </Modal>
  );
}

function IconButton({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.icon, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.inverse },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space[2],
  },
  onDark: { color: colors.onInverse },
  spacer: { width: tapTarget },
  photo: { flex: 1, minHeight: 200 },
  side: { position: 'absolute', top: '50%', marginTop: -tapTarget / 2 },
  left: { left: space[2] },
  right: { right: space[2] },
  icon: {
    width: tapTarget,
    height: tapTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.inverse,
  },
  pressed: { opacity: 0.7 },
  panel: { flexGrow: 0, maxHeight: '45%', backgroundColor: colors.canvas },
  content: { padding: space[4], gap: space[3] },
  ask: {
    gap: space[2],
    padding: space[3],
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
