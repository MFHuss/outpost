import { BackHandler } from 'react-native';

/**
 * Stops Android's system Back (the button or the edge swipe) until the returned function is
 * called. Hiding the header's back button and turning off the swipe covers iOS only, which
 * has no system Back: there this does nothing.
 */
export function holdBack(): () => void {
  const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
  return () => sub.remove();
}
