import { t } from '@outpost/i18n';
import type { Email } from '../notifications/email.js';
import {
  emailButtons,
  emailFooter,
  emailPage,
  emailParagraph,
} from '../notifications/email-layout.js';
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
  const p = (s: string) => emailParagraph(escapeHtml(s));
  const html = emailPage([
    ...opts.paragraphs.map(p),
    ...(buttons.length
      ? [emailButtons(buttons.map((b) => ({ label: escapeHtml(b.label), url: escapeHtml(b.url) })))]
      : []),
    ...tail.map(p),
    ...footer.map((f) => emailFooter(escapeHtml(f))),
  ]);
  return { to: opts.to, subject: opts.subject, text, html };
}
