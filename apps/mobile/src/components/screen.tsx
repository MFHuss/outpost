import type { ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { colors, space } from '@/lib/theme';

/**
 * A scrolling page on the warm canvas. Screens under a navigation header pass
 * `edges={['bottom']}` (or none in tabs) so the header owns the top inset.
 */
export function Screen({
  children,
  edges = ['top', 'bottom'],
  refreshing,
  onRefresh,
  footer,
  scrollToInput = false,
}: {
  children: ReactNode;
  edges?: Edge[];
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Pinned below the scroll area, e.g. a primary button in a form. */
  footer?: ReactNode;
  /**
   * For a text field far down a page under a navigation header. On iOS the scroll view then
   * makes room for the keyboard itself and scrolls to the field; the padding used otherwise
   * is short by the header's height there and never scrolls. No change on Android.
   */
  scrollToInput?: boolean;
}) {
  return (
    <SafeAreaView edges={edges} style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={!scrollToInput}
      >
        <ScrollView
          style={styles.flex}
          automaticallyAdjustKeyboardInsets={scrollToInput}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={!!refreshing}
                onRefresh={onRefresh}
                tintColor={colors.accent}
                colors={[colors.accent]}
              />
            ) : undefined
          }
        >
          {children}
        </ScrollView>
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.canvas },
  flex: { flex: 1 },
  content: { padding: space[5], gap: space[6], paddingBottom: space[10] },
  footer: {
    paddingHorizontal: space[5],
    paddingVertical: space[3],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.canvas,
  },
});
