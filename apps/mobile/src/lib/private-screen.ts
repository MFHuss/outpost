// Keeps a screen out of the app switcher and, on Android, out of screenshots and screen
// recordings while it is showing (mobile review MOB-8). Used on the private interests
// card only; event pages stay capturable on purpose.
//
// UNVERIFIED on a device: expo-screen-capture sets FLAG_SECURE on Android (which also
// blanks the recent-apps thumbnail) and blurs the app on iOS while it is in the
// switcher. Checked against the package's types, not against Apple or Google docs.
import * as ScreenCapture from 'expo-screen-capture';
import { useEffect } from 'react';
import { Platform } from 'react-native';

const KEY = 'private-interests';

export function usePrivateScreen(active: boolean) {
  useEffect(() => {
    if (!active) return;
    if (Platform.OS === 'android') {
      void ScreenCapture.preventScreenCaptureAsync(KEY).catch(() => {});
    } else if (Platform.OS === 'ios') {
      void ScreenCapture.enableAppSwitcherProtectionAsync(1).catch(() => {});
    }
    return () => {
      if (Platform.OS === 'android') {
        void ScreenCapture.allowScreenCaptureAsync(KEY).catch(() => {});
      } else if (Platform.OS === 'ios') {
        void ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => {});
      }
    };
  }, [active]);
}
