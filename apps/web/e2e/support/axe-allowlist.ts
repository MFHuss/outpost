// Serious or critical axe violations that were already in the product when the
// suite was written (2026-12-16). Each needs a reason and is reported for a
// product fix; the suite does not change product code. Remove an entry once it is fixed.
// Empty since 2026-12-16: the event page's When/Where list and the photo
// upload's file input were fixed (bug hunt B128 and its review).
export const AXE_ALLOWLIST: { rule: string; pages: string[]; reason: string }[] = [];
