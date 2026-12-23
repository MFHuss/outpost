import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t, tDynamic } from '@outpost/i18n';
import { useAnnounceOnIos } from '@/lib/announce';
import { errorKey } from '@/lib/api';
import { oneAtATime } from '@/lib/one-at-a-time';
import { fileReport, useRecapAction } from '@/lib/recap-api';
import type { ReportReason, ReportTarget } from '@/lib/report-reasons';
import { colors, space } from '@/lib/theme';
import { Button } from './button';
import { ErrorNotice, Notice } from './notice';
import { OptionRow } from './option-row';
import { Text } from './text';
import { TextField } from './text-field';

/**
 * The report form (screen 10.1) for photos (ADR 0059) and for people, events, communities
 * and announcements (ADR 0064). Reports are private: the person reported never learns who
 * sent it.
 */
export function ReportSheet({
  visible,
  target,
  reasons,
  initialReason,
  onSent,
  onClose,
  onDismissed,
}: {
  visible: boolean;
  target: { type: ReportTarget; id: string };
  reasons: readonly ReportReason[];
  initialReason?: ReportReason;
  /** The report went in (a photo reported may then leave the gallery). */
  onSent?: () => void;
  onClose: () => void;
  /** iOS only: the sheet has finished sliding away, so screen reader focus can move again. */
  onDismissed?: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | undefined>(initialReason);
  const [details, setDetails] = useState('');
  const [missing, setMissing] = useState(false);
  const send = useRecapAction(fileReport);
  const [sending] = useState(oneAtATime);
  useAnnounceOnIos(
    send.isSuccess
      ? t('report.sent')
      : missing
        ? t('report.reasonRequired')
        : send.error
          ? tDynamic(errorKey(send.error))
          : null,
  );

  // Not while a report is on its way (at most the request's own time limit): closing then
  // would offer Report again as if nothing had been sent.
  const close = () => {
    if (sending.running()) return;
    send.reset();
    setReason(initialReason);
    setDetails('');
    setMissing(false);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} onDismiss={onDismissed}>
      {/* VoiceOver's two-finger scrub closes it, as Android's back button does. */}
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']} onAccessibilityEscape={close}>
        {/* The keyboard would cover the details and Send. iOS makes room inside the scroll view;
            Android has no such setting, and doesn't resize an edge-to-edge app. The field takes new
            lines, so Return doesn't put the keyboard away: dragging does. */}
        <KeyboardAvoidingView
          style={styles.fill}
          behavior="padding"
          enabled={Platform.OS === 'android'}
        >
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            automaticallyAdjustKeyboardInsets
          >
            <Text variant="title">{t('report.title')}</Text>
            {send.isSuccess ? (
              <>
                <Notice tone="success" message={t('report.sent')} />
                <Button label={t('recap.close')} onPress={close} />
              </>
            ) : (
              <>
                <Text tone="muted">{t('report.body')}</Text>
                <Text variant="subheading" accessibilityRole="header">
                  {t('report.reasonLabel')}
                </Text>
                <View accessibilityRole="radiogroup" style={styles.options}>
                  {reasons.map((r) => (
                    <OptionRow
                      key={r}
                      label={tDynamic(`report.${r}`)}
                      selected={reason === r}
                      onPress={() => {
                        setReason(r);
                        setMissing(false);
                      }}
                    />
                  ))}
                </View>
                {missing && <Notice tone="danger" message={t('report.reasonRequired')} />}
                <TextField
                  label={t('report.detailsLabel')}
                  value={details}
                  onChangeText={setDetails}
                  maxLength={1000}
                  multiline
                />
                <ErrorNotice error={send.error} />
                <View style={styles.row}>
                  <Button
                    label={t('report.send')}
                    loading={send.isPending}
                    onPress={() => {
                      if (!reason) {
                        setMissing(true);
                        return;
                      }
                      sending
                        .run(async () => {
                          await send.mutateAsync({
                            targetType: target.type,
                            targetId: target.id,
                            reason,
                            ...(details.trim() && { details: details.trim() }),
                          });
                          onSent?.();
                        })
                        .catch(() => {
                          // Shown above from send.error.
                        });
                    }}
                  />
                  <Button
                    tone="quiet"
                    label={t('report.cancel')}
                    disabled={send.isPending}
                    onPress={close}
                  />
                </View>
              </>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  safe: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space[5], gap: space[4] },
  options: { gap: space[1] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
