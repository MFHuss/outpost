/** Event slugs are lowercase letters, digits and hyphens (apps/api common/slug.ts). */
export function isEventSlug(value: string): boolean {
  return /^[a-z0-9-]{1,80}$/.test(value);
}
