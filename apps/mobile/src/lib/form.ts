import { tDynamic } from '@outpost/i18n';

/**
 * What a screen reader reads after a field's own label. The error replaces the help text while
 * there is one, as it does on screen, so a person who moves back to fix the field hears why.
 */
export function fieldHint(help: string | undefined, error: string | undefined): string | undefined {
  return error || help;
}

/**
 * The message to show by the pinned button and announce when a form check fails. Fields can be
 * scrolled out of sight, so the error under them is not enough on its own. `order` lists the
 * fields as the screen shows them, top first: the schema's own order (and the order errors are
 * collected in) is not the screen's. Fields not listed come last, in the order given. Null when
 * there is no error.
 */
export function firstFormError(
  errors: Readonly<Record<string, string>>,
  order: readonly string[] = [],
): string | null {
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i === -1 ? order.length : i;
  };
  const keys = Object.keys(errors)
    .map((key, i) => ({ key, i }))
    .sort((a, b) => rank(a.key) - rank(b.key) || a.i - b.i);
  for (const { key } of keys) if (errors[key]!.trim() !== '') return errors[key]!;
  return null;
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

/** Whether a field, or part of it, is above or below what the page shows (both in window units). */
export function outOfView(
  field: { y: number; height: number },
  page: { y: number; height: number },
): boolean {
  return field.y < page.y || field.y + field.height > page.y + page.height;
}
