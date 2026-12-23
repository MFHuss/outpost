/**
 * The reason a suspension writes on each date it cancels (moderation.service.ts,
 * suspendUser). It marks the dates that are made again when the host is restored
 * (series-materializer.ts); a date the host cancelled themselves stays cancelled.
 * The suspend and restore test in events-core.e2e-spec covers the two staying in
 * step.
 */
export const SUSPENSION_CANCEL_REASON = 'The host is no longer available.';

/**
 * The reason people may read. A suspension's is a marker, not a message: guests
 * and co-hosts are told only that the plan was cancelled, the same words as for
 * any cancellation without a note.
 */
export function shownCancelReason(event: { cancelReason: string | null }): string | null {
  return event.cancelReason === SUSPENSION_CANCEL_REASON ? null : event.cancelReason;
}
