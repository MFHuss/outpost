// Keeps a screen out of the app switcher and, on Android, out of screenshots and screen
// recordings while it is showing (mobile review MOB-8). Used on the private interests
// card and on recap photos (the gallery, Your photos and the viewer); event pages stay
// capturable on purpose.
//
// expo-screen-capture sets FLAG_SECURE on Android: screenshots come out black (seen on an
// Android 16 emulator, 2026-12-23). UNVERIFIED on a device: that it blanks the recent-apps
// thumbnail too, and that iOS blurs the app while it is in the switcher.
import * as ScreenCapture from 'expo-screen-capture';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useId, useState } from 'react';
import { Platform } from 'react-native';

// iOS has one switch for the whole app, so it stays on while any private screen
// shows (the viewer opens over the gallery). Android counts keys, not uses, so
// each screen instance has its own key (two galleries for two events, say).
let iosActive = 0;

/**
 * On only while `active` and the screen is focused: a gallery further down the
 * stack doesn't keep an event page pushed over it out of the switcher.
 */
export function usePrivateScreen(active: boolean) {
  const key = `private-${useId()}`;
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const on = active && focused;
  useEffect(() => {
    if (!on) return;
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
  }, [on, key]);
}
