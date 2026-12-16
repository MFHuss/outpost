/**
 * Whether a typed contact is the venue's current one. The API keeps the address
 * case-insensitively (citext), so a change of case alone is no change and needs
 * no new check.
 */
export function sameAddress(typed: string, current: string | null | undefined): boolean {
  return typed.trim().toLowerCase() === (current ?? '').trim().toLowerCase();
}
