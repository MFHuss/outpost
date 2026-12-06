import { tDynamic } from '@outpost/i18n';

/** Zod issues to translated messages by field. Validation messages are i18n keys. */
export function fieldErrors(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? '_');
    out[key] ??= tDynamic(issue.message);
  }
  return out;
}
