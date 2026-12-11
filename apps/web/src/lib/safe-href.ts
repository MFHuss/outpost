/**
 * An outside link that arrived from the API, or undefined when it isn't https.
 * For paths on this site use safeNextPath.
 */
export function safeExternalHref(value: string | null | undefined): string | undefined {
  if (!value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === 'https:' ? url.href : undefined;
}
