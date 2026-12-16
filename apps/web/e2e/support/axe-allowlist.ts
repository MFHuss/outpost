// Serious or critical axe violations that were already in the product when the
// suite was written (2026-12-16). Each needs a reason and is reported for a
// product fix; the suite does not change product code. Remove an entry once it is fixed.
export const AXE_ALLOWLIST: { rule: string; pages: string[]; reason: string }[] = [
  {
    rule: 'definition-list',
    pages: ['event', 'event-signed-out'],
    reason:
      'The When/Where list on the event page wraps each dt/dd pair in a div that axe does not accept as a dl child (apps/web/src/app/(app)/e/[slug]/page.tsx:180).',
  },
  {
    rule: 'dlitem',
    pages: ['event', 'event-signed-out'],
    reason: 'Same markup as definition-list above: dt/dd not direct children of the dl.',
  },
  {
    rule: 'label',
    pages: ['create'],
    reason:
      'The hidden file input behind "Add a photo" has no label (apps/web/src/components/photo-upload.tsx:131).',
  },
];
