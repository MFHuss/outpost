/**
 * The page after joining (screen 4.5). It never carries the invite token: the person is on the
 * list by then, so the API lets them read the event without it.
 */
export const joinedPath = (slug: string) => `/e/${encodeURIComponent(slug)}/in`;
