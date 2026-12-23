import { router, type Href } from 'expo-router';

/**
 * Makes `path` the only screen, after signing in or out. Event pages are open to everyone, so
 * one opened earlier outlives the change and would show, or be a Back away, instead.
 * Waits a tick: until the screens behind the sign-in guard have left the stack, canDismiss()
 * counts them and dismissAll() then finds nothing to go back to.
 */
export function startAgainFrom(path: Href) {
  setTimeout(() => {
    if (router.canDismiss()) router.dismissAll();
    router.replace(path);
  }, 0);
}
