/**
 * The paid-event timeline (payments.md, "Key rules"; ADR 0030). Pure, so the
 * edge cases are unit-tested.
 */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

/** Holds are placed at most this long before go/no-go (payments.md: hold windows verified 2026-09-29). */
export const HOLD_LEAD_MS = 3 * DAY_MS;
/** A failed hold keeps the spot this long (screen 4.7). */
export const HOLD_FIX_MS = 24 * HOUR_MS;

export const GO_NO_GO_DEFAULT_HOURS = 48;
export const GO_NO_GO_MIN_HOURS = 2;
export const GO_NO_GO_MAX_HOURS = 14 * 24;

export function goNoGoAt(startsAt: Date, hoursBefore = GO_NO_GO_DEFAULT_HOURS): Date {
  return new Date(startsAt.getTime() - hoursBefore * HOUR_MS);
}

export function holdWindowOpensAt(goNoGo: Date): Date {
  return new Date(goNoGo.getTime() - HOLD_LEAD_MS);
}

/** Short notice: a commit now places its hold straight away, while the person is there. */
export function holdWindowOpen(goNoGo: Date, now = new Date()): boolean {
  return now.getTime() >= holdWindowOpensAt(goNoGo).getTime();
}

/**
 * Until when a person whose hold failed can fix their card: 24 hours, but never
 * past go/no-go. After go/no-go this is already in the past; the engine then
 * releases the spot instead of offering a window (`PaymentEngine.holdFailed`).
 */
export function holdFixDeadline(goNoGo: Date, now = new Date(), maxMs = HOLD_FIX_MS): Date {
  return new Date(Math.min(now.getTime() + maxMs, goNoGo.getTime()));
}

/** Business days after `from` (Saturday and Sunday skipped; holidays are not known, UNVERIFIED). */
export function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(from.getTime());
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}
