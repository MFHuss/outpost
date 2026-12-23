import { StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { colors, pinning, shadows } from '@/lib/theme';

/**
 * How a card is pinned to the board (ADR 0028): a slight tilt picked from `key`,
 * so a card looks the same every visit. With reduce motion on, cards stay straight.
 * Cards and photos only: never text, controls or panels that hold controls.
 */
export function usePinning(key: string) {
  const reduced = useReducedMotion();
  const pin = pinning(key);
  return {
    tape: pin.tape,
    // Never undefined: React Native's development check crashes when a transform goes away.
    transform: reduced ? [] : [{ rotate: pin.tilt }],
  };
}

/** Washi tape or a push pin holding a card up. Decoration only. */
export function Fastener({ tape }: { tape: boolean }) {
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={tape ? styles.tape : styles.pin}
    />
  );
}

const styles = StyleSheet.create({
  tape: {
    position: 'absolute',
    top: -10,
    alignSelf: 'center',
    width: 80,
    height: 20,
    backgroundColor: colors.tape,
    transform: [{ rotate: '-3deg' }],
    zIndex: 1,
  },
  pin: {
    position: 'absolute',
    top: -6,
    alignSelf: 'center',
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.surface,
    backgroundColor: colors.pin,
    zIndex: 1,
    ...shadows.card,
  },
});
