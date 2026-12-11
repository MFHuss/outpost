/**
 * Escapes LIKE wildcards in user text before it reaches a Prisma `contains`
 * filter, so `%` and `_` match themselves (security review 2026-12, API-12).
 * Unescaped, a query of `%%%` or `____` matches everything and forces a scan.
 * Postgres's default LIKE escape character is the backslash, so it is escaped
 * too.
 */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}
