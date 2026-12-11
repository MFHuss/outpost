/** Whole cents from a dollar amount as typed ("15", "15.5", "$15.50"); 0 when empty, NaN when unreadable. */
export function centsFrom(price: string): number {
  const clean = price.replace(/[$,\s]/g, '');
  if (!clean) return 0;
  return /^\d+(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : NaN;
}
