// Shared event links open in the app (Android App Links use pathPrefix "/e/"), but two
// paths under /e/ have no screen in the app: the host's edit page and the calendar file.
// Android's intent filters cannot leave them out on every version (pathPattern has no
// exclusion, and pathAdvancedPattern needs Android 12), so the app sends them on to the
// browser itself. Pure, so it can be tested without native modules.

const WEB_ONLY = /^\/e\/([^/?#]+)\/(edit|calendar\.ics)\/?$/;

export interface WebOnlyLink {
  /** Where to open it: the incoming https URL, or the web origin plus the path. */
  webUrl: string;
  /** The app screen to show underneath: that event's page. */
  appPath: string;
}

/**
 * For a link the app was opened with (a full URL or a path), the web page to open
 * instead, or null when the app has a screen for it.
 */
export function webOnlyLink(incoming: string, webOrigin: string): WebOnlyLink | null {
  let url: URL;
  try {
    url = new URL(incoming, webOrigin);
  } catch {
    return null;
  }
  const match = WEB_ONLY.exec(url.pathname);
  if (!match) return null;
  // Only ever hand an https page to the browser; a custom-scheme link goes to the web origin.
  const base = url.protocol === 'https:' ? url.origin : webOrigin;
  return { webUrl: `${base}${url.pathname}${url.search}`, appPath: `/e/${match[1]}` };
}
