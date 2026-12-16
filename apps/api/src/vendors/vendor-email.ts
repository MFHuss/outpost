import { t } from '@outpost/i18n';
import type { Email } from '../notifications/email.js';
import { escapeHtml } from '../notifications/email-templates.js';

/**
 * Emails to a venue. Not `plainEmail`: its footer points at account settings, and
 * a venue has no account. Every value is escaped; links are only Outpost's own.
 */
export function venueEmail(opts: {
  to: string;
  subject: string;
  paragraphs: string[];
  buttons?: { label: string; url: string }[];
  tail?: string[];
  venueName: string;
  footerUrl: string;
}): Email {
  const footer = [
    t('venueEmail.footer', { venue: opts.venueName }),
    t('venueEmail.footerLink', { url: opts.footerUrl }),
  ];
  const buttons = opts.buttons ?? [];
  const tail = opts.tail ?? [];
  const text = [
    ...opts.paragraphs,
    '',
    ...buttons.map((b) => `${b.label}: ${b.url}`),
    ...(buttons.length ? [''] : []),
    ...tail,
    ...(tail.length ? [''] : []),
    ...footer,
  ].join('\n');
  const p = (s: string) =>
    `<p style="font-size:16px;line-height:1.5;margin:0 0 12px">${escapeHtml(s)}</p>`;
  const html = `<!doctype html><html><body style="margin:0;background:#FFF8F4;font-family:Helvetica,Arial,sans-serif;color:#2D1608">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="font-weight:700;font-size:18px;margin:0 0 24px">Outpost</p>
${opts.paragraphs.map(p).join('\n')}
${buttons.length ? `<p style="margin:20px 0 20px">${buttons.map((b) => `<a href="${escapeHtml(b.url)}" style="display:inline-block;background:#C84A26;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px;margin:0 8px 8px 0">${escapeHtml(b.label)}</a>`).join('')}</p>` : ''}
${tail.map(p).join('\n')}
${footer.map((f) => `<p style="font-size:13px;color:#7A4030;line-height:1.5;margin:0 0 6px">${escapeHtml(f)}</p>`).join('\n')}
</div></body></html>`;
  return { to: opts.to, subject: opts.subject, text, html };
}
