/**
 * The community the event form starts on, from `/create?community=<id>`. Only a
 * community the viewer hosts counts; anything else leaves it on "just me".
 */
export function preselectedCommunity(
  requested: string | undefined,
  hosting: { id: string }[],
): string {
  return requested && hosting.some((c) => c.id === requested) ? requested : '';
}
