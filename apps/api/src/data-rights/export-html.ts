import { t, type MessageKey } from '@outpost/i18n';
import { EMAIL_COLORS } from '../notifications/email-layout.js';
import { escapeHtml } from '../notifications/email-templates.js';

/**
 * data.html: the same content as data.json on one page, for reading in a browser
 * (spec 2.6). Everything is escaped; there are no scripts or images, and the page's
 * own policy forbids loading anything. Only https: URLs become links.
 */

/** The file's sections, in order. The Your data screen lists them from here (data-export.service.ts). */
export const SECTIONS = [
  'account',
  'profile',
  'settings',
  'interests',
  'privateInterests',
  'consents',
  'photos',
  'recaps',
  'recapTakedowns',
  'events',
  'venuesAdded',
  'communities',
  'announcements',
  'people',
  'notifications',
  'devices',
  'reportsFiled',
  'moderation',
  'tagRequests',
  'payments',
  'payouts',
  'accessHistory',
  'companies',
  'notIncluded',
] as const;

const isPlain = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** A link only for a well-formed https: URL; anything else (javascript:, data:) is text. */
export function linkOrText(text: string): string {
  if (/^https:\/\//i.test(text)) {
    try {
      if (new URL(text).protocol === 'https:') {
        return `<a href="${escapeHtml(text)}" rel="noreferrer noopener">${escapeHtml(text)}</a>`;
      }
    } catch {
      // Not a URL: plain text below.
    }
  }
  return escapeHtml(text);
}

function value(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return linkOrText(v);
  if (typeof v === 'number' || typeof v === 'boolean') return escapeHtml(String(v));
  if (Array.isArray(v)) {
    if (!v.length) return '<p class="none">None</p>';
    if (v.every(isPlain)) return table(v);
    return `<ul>${v.map((x) => `<li>${value(x)}</li>`).join('')}</ul>`;
  }
  if (isPlain(v)) return pairs(v);
  return escapeHtml(String(v));
}

function table(rows: Record<string, unknown>[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const head = cols.map((c) => `<th>${escapeHtml(c)}</th>`).join('');
  const body = rows
    .map((r) => `<tr>${cols.map((c) => `<td>${value(r[c])}</td>`).join('')}</tr>`)
    .join('\n');
  return `<table><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table>`;
}

function pairs(obj: Record<string, unknown>): string {
  const rows = Object.entries(obj)
    .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${value(v)}</td></tr>`)
    .join('\n');
  return `<table class="pairs"><tbody>\n${rows}\n</tbody></table>`;
}

/** The emails' colours. A link keeps the browser's own, which follows color-scheme too. */
const vars = (c: (typeof EMAIL_COLORS)['light']) =>
  `--canvas:${c.canvas};--surface:${c.surface};--border:${c.border};--text:${c.text};--muted:${c.muted}`;
const STYLE =
  `:root{color-scheme:light dark;${vars(EMAIL_COLORS.light)}}` +
  `@media (prefers-color-scheme:dark){:root{${vars(EMAIL_COLORS.dark)}}}` +
  'body{font-family:Helvetica,Arial,sans-serif;color:var(--text);background:var(--canvas);margin:0;padding:24px;line-height:1.45}' +
  'h1{font-size:24px}h2{font-size:19px;margin-top:32px;border-bottom:1px solid var(--border);padding-bottom:4px}' +
  'table{border-collapse:collapse;margin:8px 0;font-size:14px}th,td{border:1px solid var(--border);padding:4px 8px;text-align:left;vertical-align:top}' +
  'th{background:var(--surface)}.pairs th{width:14em}.none{color:var(--muted)}';

export function renderExportHtml(doc: Record<string, unknown>): string {
  const generatedAt = typeof doc.generatedAt === 'string' ? doc.generatedAt : '';
  const sections = SECTIONS.filter((s) => s in doc)
    .map((s) => {
      const heading = t(`dataExport.sections.${s}` as MessageKey);
      return `<section><h2>${escapeHtml(heading)}</h2>\n${value(doc[s]) || '<p class="none">None</p>'}</section>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(t('dataExport.title'))}</title>
<style>${STYLE}</style></head>
<body>
<h1>${escapeHtml(t('dataExport.title'))}</h1>
<p>${escapeHtml(t('dataExport.made', { date: generatedAt }))}</p>
${sections}
</body></html>
`;
}
