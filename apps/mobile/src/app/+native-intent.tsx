// Incoming links, before Expo Router matches them to a screen. The edit page and the
// calendar file under /e/ have no app screen, so they open in the in-app browser and
// the app shows that event's page. The in-app browser loads the page itself rather
// than asking Android which app handles the link, so it does not come back here.
// UNVERIFIED on a device: no phone is available to check the no-loop behaviour.
import * as WebBrowser from 'expo-web-browser';
import { config } from '@/lib/config';
import { logWarning } from '@/lib/log';
import { webOnlyLink } from '@/lib/web-only-link';

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    const link = webOnlyLink(path, config.webUrl);
    if (!link) return path;
    void WebBrowser.openBrowserAsync(link.webUrl).catch((e: unknown) =>
      logWarning('Could not open a web-only link', e),
    );
    return link.appPath;
  } catch (e) {
    logWarning('Could not read an incoming link', e);
    return path;
  }
}
