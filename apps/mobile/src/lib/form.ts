import { tDynamic } from '@outpost/i18n';

/**
 * What a screen reader reads after a field's own label. The error replaces the help text while
 * there is one, as it does on screen, so a person who moves back to fix the field hears why.
 */
export function fieldHint(help: string | undefined, error: string | undefined): string | undefined {
  return error || help;
}

/**
 * The message to announce when a form check fails: the first error, which is the first field in
 * the form's order. Fields can be scrolled out of sight behind a pinned button, so the error
 * under them is not enough on its own. Null when there is none.
 */
export function firstFormError(errors: Readonly<Record<string, string>>): string | null {
  return Object.values(errors).find((message) => message.trim() !== '') ?? null;
}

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
