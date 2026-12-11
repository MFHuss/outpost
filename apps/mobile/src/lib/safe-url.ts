// Links that come from other people (a community's group chat link) open only
// if they are plain https. The API already refuses anything else on write
// (packages/validation/src/communities.ts); this is the client's own check, as
// the web has in safeExternalHref (security review WEB-9, mobile review MOB-4).
// A regex rather than URL, which React Native has not always implemented fully.

const HTTPS = /^https:\/\/[^\s/?#@\\]+(?:[/?#]\S*)?$/i;

/** The link if it is https with no credentials or whitespace, else null. */
export function safeExternalUrl(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v && HTTPS.test(v) ? v : null;
}
