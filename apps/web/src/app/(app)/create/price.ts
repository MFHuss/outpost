/** Whole cents from a dollar amount as typed ("15", "15.5", "$15.50", "5,50"); 0 when empty, NaN when unreadable. A comma is a decimal separator only as "5,50" or "1,5" with no period, and a thousands separator only before exactly three digits. Mirrored in apps/mobile/src/lib/create-event.ts: keep both identical. */
export function centsFrom(price: string): number {
  const clean = price.replace(/[$\s]/g, '');
  if (!clean) return 0;
  let plain: string;
  if (!clean.includes(',')) {
    plain = clean;
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(clean)) {
    // "1,000" and "1,000.50": commas are thousands separators.
    plain = clean.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(clean)) {
    // "5,50" and "1,5": a lone comma before one or two digits is the decimal separator.
    plain = clean.replace(',', '.');
  } else {
    return NaN; // "1.234,56", "1,00,0", "5,5,5", "5,": never guess with money.
  }
  return /^\d+(\.\d{1,2})?$/.test(plain) ? Math.round(Number(plain) * 100) : NaN;
}
