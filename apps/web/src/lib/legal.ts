import type { MessageKey } from '@outpost/i18n';

/**
 * The legal pages (SOC-APP-19). Their text is for a lawyer to write; until it is
 * final each page shows only a draft notice (docs/open-questions.md, OQ-12).
 * Mobile links to the same paths on the web.
 */
export const LEGAL_PAGES: { href: string; title: MessageKey }[] = [
  { href: '/help/terms', title: 'legal.termsTitle' },
  { href: '/help/privacy', title: 'legal.privacyTitle' },
  { href: '/help/refunds', title: 'legal.refundsTitle' },
];
