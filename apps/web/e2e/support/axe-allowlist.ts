// Serious or critical axe violations that were already in the product when the
// suite was written. Each needs a reason and is reported for a product fix;
// the suite does not change product code. Remove an entry once it is fixed.
export const AXE_ALLOWLIST: { rule: string; pages: string[]; reason: string }[] = [];
