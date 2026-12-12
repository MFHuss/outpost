/** Dollars and cents for people (CAD only at launch). Always from cents the API returned. */
export function money(cents: number, currency = 'CAD'): string {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency }).format(cents / 100);
}
