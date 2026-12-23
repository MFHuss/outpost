import { useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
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
}: {
  children: ReactNode;
  edges?: Edge[];
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Pinned below the scroll area, e.g. a primary button in a form. */
  footer?: ReactNode;
}) {
  // KeyboardAvoidingView only knows where it sits inside its parent. Under a navigation header
  // that is too high by the header, and the keyboard covers the footer by as much. So it gets the
  // screen's own distance from the top of the window.
  const root = useRef<View>(null);
  const [top, setTop] = useState(0);
  return (
    <SafeAreaView
      ref={root}
      edges={edges}
      style={styles.safe}
      onLayout={() => root.current?.measureInWindow((_x, y) => setTop(y))}
    >
      {/* On Android too: an edge-to-edge app (always, from Android 15) is not resized for the keyboard. */}
      <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={top}>
        <ScrollView
          style={styles.flex}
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
