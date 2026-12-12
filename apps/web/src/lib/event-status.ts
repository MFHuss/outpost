/**
 * An event that has happened. `paid_out` is a completed paid event whose host
 * payout has gone out, so it reads the same as `completed` to everyone.
 */
export function isOverStatus(status: string): boolean {
  return status === 'completed' || status === 'paid_out';
}
