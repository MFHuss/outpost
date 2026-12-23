/**
 * Cards used to be tilted and held up by tape or a push pin. They are flat now
 * (ADR 0062), so this gives no tilt and <Fastener> draws nothing. Both stay so the
 * screens that call them keep building, and go in the clean-up (X1).
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the callers still pass a key
export function pinning(_key: string) {
  return { tilt: '', tape: false };
}

/** Draws nothing. See pinning(). */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the callers still pass it
export function Fastener(_props: { tape: boolean }) {
  return null;
}
