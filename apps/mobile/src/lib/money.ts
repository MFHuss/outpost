/**
 * Dollars and cents for people (CAD only at launch). Always from cents the API returned.
 * `short` leaves out ".00", for the plan card: "$33", but "$12.50".
 */
export function money(cents: number, currency = 'CAD', short = false): string {
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency,
    ...(short && cents % 100 === 0 && { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
  }).format(cents / 100);
}
