// TanStack Query listens for the browser's visibilitychange, which React Native never
// fires. This ties "focused" to the app being in the foreground, so stale queries on
// mounted screens (the tabs stay mounted) refetch when the person comes back.
import type { AppStateStatus } from 'react-native';

interface AppStateLike {
  addEventListener(type: 'change', listener: (state: AppStateStatus) => void): { remove(): void };
}

interface FocusManagerLike {
  setEventListener(setup: (setFocused: (focused?: boolean) => void) => () => void): void;
}

export function connectAppFocus(focusManager: FocusManagerLike, appState: AppStateLike): void {
  focusManager.setEventListener((setFocused) => {
    const sub = appState.addEventListener('change', (state) => setFocused(state === 'active'));
    return () => sub.remove();
  });
}
