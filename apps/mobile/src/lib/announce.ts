import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Reads a message out to a screen reader when it appears (or comes back after being
 * cleared), as the forms do with announceForAccessibility since #125.
 */
export function useAnnounce(message: string | null): void {
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
}
