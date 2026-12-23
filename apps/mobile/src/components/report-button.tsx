import { Flag } from 'phosphor-react-native';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, type Text as RNText } from 'react-native';
import { t } from '@outpost/i18n';
import { reasonsFor, type ReportTarget } from '@/lib/report-reasons';
import { colors } from '@/lib/theme';
import { Button } from './button';
import { ReportSheet } from './report-sheet';
import { Text } from './text';

/**
 * Screen 10.1: "Report" on a person, event, community or announcement (ADR 0064). Once the
 * report is in, the button gives way to the same thank-you the web shows in its place.
 */
export function ReportButton({
  target,
  label,
  flush,
}: {
  target: { type: ReportTarget; id: string };
  label: string;
  flush?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const sentRef = useRef<RNText>(null);
  const done = sent && !open;

  // The button a screen reader was on has gone, so it is moved to what replaced it.
  const focusSent = () => {
    const node = findNodeHandle(sentRef.current);
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  };
  useEffect(() => {
    if (done) focusSent();
  }, [done]);

  return (
    <>
      {done ? (
        <Text ref={sentRef} variant="small" tone="muted">
          {t('report.sent')}
        </Text>
      ) : (
        <Button
          tone="quiet"
          flush={flush}
          label={label}
          icon={<Flag size={18} color={colors.accentPressed} />}
          onPress={() => setOpen(true)}
        />
      )}
      <ReportSheet
        visible={open}
        target={target}
        reasons={reasonsFor(target.type)}
        onSent={() => setSent(true)}
        onClose={() => setOpen(false)}
        // iOS moves focus itself while the sheet slides away, so it is set again after.
        onDismissed={focusSent}
      />
    </>
  );
}
