// Keeps a screen out of the app switcher and, on Android, out of screenshots and screen
// recordings while it is showing (mobile review MOB-8). Used on the private interests
// card and on recap photos (the gallery and the viewer); event pages stay capturable
// on purpose.
//
// UNVERIFIED on a device: expo-screen-capture sets FLAG_SECURE on Android (which also
// blanks the recent-apps thumbnail) and blurs the app on iOS while it is in the
// switcher. Checked against the package's types, not against Apple or Google docs.
import * as ScreenCapture from 'expo-screen-capture';
import { useEffect } from 'react';
import { Platform } from 'react-native';

// iOS has one switch for the whole app, so it stays on while any private screen
// shows (the viewer opens over the gallery). Android keeps a list of keys itself.
let iosActive = 0;

export function usePrivateScreen(active: boolean, key = 'private-interests') {
  useEffect(() => {
    if (!active) return;
    if (Platform.OS === 'android') {
      void ScreenCapture.preventScreenCaptureAsync(key).catch(() => {});
    } else if (Platform.OS === 'ios') {
      if (iosActive++ === 0) {
        void ScreenCapture.enableAppSwitcherProtectionAsync(1).catch(() => {});
      }
    }
    return () => {
      if (Platform.OS === 'android') {
        void ScreenCapture.allowScreenCaptureAsync(key).catch(() => {});
      } else if (Platform.OS === 'ios') {
        if (--iosActive === 0) {
          void ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => {});
        }
      }
    };
  }, [active, key]);
}
