import { useEffect } from 'react';
import { AccessibilityInfo, findNodeHandle, Platform } from 'react-native';

/**
 * Reads a message out to a screen reader when it appears (or comes back after being
 * cleared), as the forms do with announceForAccessibility since #125.
 */
export function useAnnounce(message: string | null): void {
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
}

/**
 * The same for a message in a live region: TalkBack reads that itself, but VoiceOver has no
 * live regions, so only iOS is told. A danger or success Notice already does this.
 */
export function useAnnounceOnIos(message: string | null): void {
  useAnnounce(Platform.OS === 'ios' ? message : null);
}

/** Moves a screen reader to something on the screen, e.g. a new screen's heading. */
export function focusOn(node: Parameters<typeof findNodeHandle>[0]): void {
  const handle = findNodeHandle(node);
  if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
}
