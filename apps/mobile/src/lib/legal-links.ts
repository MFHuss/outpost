import type { MessageKey } from '@outpost/i18n';

/**
 * The legal pages live on the web (SOC-APP-19); the app opens them in the
 * browser. Paths match apps/web/src/lib/legal.ts. Their text is for a lawyer to
 * write, and each page says it is a draft until then.
 */
const PAGES: { path: string; title: MessageKey }[] = [
  { path: '/help/terms', title: 'legal.termsTitle' },
  { path: '/help/privacy', title: 'legal.privacyTitle' },
  { path: '/help/refunds', title: 'legal.refundsTitle' },
];

export function legalLinks(webUrl: string): { url: string; title: MessageKey }[] {
  const base = webUrl.replace(/\/+$/, '');
  return PAGES.map(({ path, title }) => ({ url: `${base}${path}`, title }));
}
