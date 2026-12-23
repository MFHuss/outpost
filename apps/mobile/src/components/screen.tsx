import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { outOfView } from '@/lib/form';
import { colors, space } from '@/lib/theme';

const RevealContext = createContext<(view: View) => void>(() => {});

/**
 * Put the returned ref on a field whose suggestions open below it. When `showing` turns true the
 * page scrolls the field to the top, so the suggestions aren't behind the keyboard or the footer.
 */
export function useRevealWhen(showing: boolean) {
  const reveal = useContext(RevealContext);
  const ref = useRef<View>(null);
  useEffect(() => {
    if (showing && ref.current) reveal(ref.current);
  }, [showing, reveal]);
  return ref;
}

/** What a screen can ask of its own page, through `handle`. */
export interface ScreenHandle {
  /** Puts something in the page at the top of it, at once: nothing slides. */
  jumpTo: (view: View) => void;
}

/** For a control that leads to another part of the page: scrolls there, and takes a screen reader along. */
export function useGoTo() {
  const reveal = useContext(RevealContext);
  return useCallback(
    (view: View | null) => {
      if (!view) return;
      reveal(view);
      const node = findNodeHandle(view);
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    },
    [reveal],
  );
}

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
  handle,
  onWindow,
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
  handle?: Ref<ScreenHandle>;
  /** Which part of the page is on screen, as it scrolls and as the room for it changes. */
  onWindow?: (window: { top: number; bottom: number }) => void;
}) {
  // KeyboardAvoidingView only knows where it sits inside its parent. Under a navigation header
  // that is too high by the header, and the keyboard covers the footer by as much. So it gets the
  // screen's own distance from the top of the window.
  const root = useRef<View>(null);
  const [top, setTop] = useState(0);
  const scroll = useRef<ScrollView>(null);
  const content = useRef<View>(null!); // null only until mounted; the prop's type wants no null
  const reveal = useCallback((view: View) => {
    if (!content.current) return;
    view.measureLayout(content.current, (_x, y) => {
      const go = (animated: boolean) => scroll.current?.scrollTo({ y: y - space[3], animated });
      AccessibilityInfo.isReduceMotionEnabled().then(
        (reduced) => go(!reduced),
        () => go(false),
      );
    });
  }, []);
  // Android scrolls a field that takes focus out from under the keyboard. iOS does not once the
  // page has shrunk for it, so a field low on the page would be typed into unseen.
  useEffect(() => {
    if (Platform.OS !== 'ios' || scrollToInput) return;
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      const field = TextInput.State.currentlyFocusedInput();
      const page = scroll.current?.getNativeScrollRef();
      if (!field || !page || !content.current) return;
      page.measureInWindow((_px, pageTop, _pw, pageHeight) =>
        field.measureInWindow((_x, y, _w, height) => {
          if (!outOfView({ y, height }, { y: pageTop, height: pageHeight })) return;
          // Its label comes along. A field of another screen has no place in this page.
          field.measureLayout(
            content.current,
            (_fx, fieldTop) =>
              scroll.current?.scrollTo({ y: Math.max(0, fieldTop - space[12]), animated: true }),
            () => {},
          );
        }),
      );
    });
    return () => shown.remove();
  }, [scrollToInput]);
  useImperativeHandle(handle, () => ({
    jumpTo: (view) =>
      view.measureLayout(content.current, (_x, y) =>
        scroll.current?.scrollTo({ y: y - space[3], animated: false }),
      ),
  }));
  const at = useRef({ top: 0, height: 0 });
  const moved = (next: Partial<{ top: number; height: number }>) => {
    if (!onWindow) return;
    at.current = { ...at.current, ...next };
    onWindow({ top: at.current.top, bottom: at.current.top + at.current.height });
  };
  return (
    <SafeAreaView
      ref={root}
      edges={edges}
      style={styles.safe}
      onLayout={() => root.current?.measureInWindow((_x, y) => setTop(y))}
    >
      {/* On Android too: an edge-to-edge app (always, from Android 15) is not resized for the keyboard. */}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
        keyboardVerticalOffset={top}
        enabled={!(scrollToInput && Platform.OS === 'ios')}
      >
        <ScrollView
          ref={scroll}
          innerViewRef={content}
          style={styles.flex}
          automaticallyAdjustKeyboardInsets={scrollToInput}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={32}
          onScroll={onWindow && ((e) => moved({ top: e.nativeEvent.contentOffset.y }))}
          onLayout={onWindow && ((e) => moved({ height: e.nativeEvent.layout.height }))}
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
          <RevealContext value={reveal}>{children}</RevealContext>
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
