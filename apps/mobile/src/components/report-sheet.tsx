import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t, tDynamic } from '@outpost/i18n';
import { fileReport, useRecapAction } from '@/lib/recap-api';
import type { ReportReason } from '@/lib/recap-state';
import { colors, space } from '@/lib/theme';
import { Button } from './button';
import { ErrorNotice, Notice } from './notice';
import { OptionRow } from './option-row';
import { Text } from './text';
import { TextField } from './text-field';

/**
 * Reporting a photo, or an event from its photos, in the app (spec choice 14;
 * ADR 0059; the rest of reporting stays on the web, ADR 0021). Reports are private: the
 * person reported never learns who sent it.
 */
export function ReportSheet({
  visible,
  target,
  reasons,
  initialReason,
  onSent,
  onClose,
}: {
  visible: boolean;
  target: { type: 'recap' | 'event'; id: string };
  reasons: readonly ReportReason[];
  initialReason?: ReportReason;
  /** The report went in (a photo reported may then leave the gallery). */
  onSent?: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | undefined>(initialReason);
  const [details, setDetails] = useState('');
  const [missing, setMissing] = useState(false);
  const send = useRecapAction(fileReport);

  const close = () => {
    send.reset();
    setReason(initialReason);
    setDetails('');
    setMissing(false);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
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
                    send.mutate(
                      {
                        targetType: target.type,
                        targetId: target.id,
                        reason,
                        ...(details.trim() && { details: details.trim() }),
                      },
                      { onSuccess: () => onSent?.() },
                    );
                  }}
                />
                <Button tone="quiet" label={t('report.cancel')} onPress={close} />
              </View>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space[5], gap: space[4] },
  options: { gap: space[1] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
