import { t, type MessageKey } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import type { Email } from './email.js';

export interface EventSummary {
  title: string;
  startsAt: Date;
  timezone: string;
  place?: string;
  url: string;
}

export function formatWhen(startsAt: Date, timezone: string): string {
  return formatInZone(startsAt, timezone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * One plain layout for every transactional email: a sentence or two, the event
 * details, one link. No images, so it reads the same in every mail app.
 */
export function eventEmail(opts: {
  to: string;
  subjectKey: MessageKey;
  bodyKeys: { key: MessageKey; vars?: Record<string, string> }[];
  event: EventSummary;
  settingsUrl: string;
  attachments?: Email['attachments'];
}): Email {
  const vars = { title: opts.event.title };
  const subject = t(opts.subjectKey, { ...vars, ...opts.bodyKeys[0]?.vars });
  const paragraphs = opts.bodyKeys.map(({ key, vars: v }) => t(key, { ...vars, ...v }));
  const details = [formatWhen(opts.event.startsAt, opts.event.timezone), opts.event.place].filter(
    (x): x is string => !!x,
  );
  const footer = t('email.footer', { settingsUrl: opts.settingsUrl });
  const linkLabel = t('email.viewEvent');

  const text = [
    ...paragraphs,
    '',
    ...details,
    '',
    `${linkLabel}: ${opts.event.url}`,
    '',
    footer,
  ].join('\n');

  const html = `<!doctype html><html><body style="margin:0;background:#FFF8F4;font-family:Helvetica,Arial,sans-serif;color:#2D1608">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="font-weight:700;font-size:18px;margin:0 0 24px">Outpost</p>
${paragraphs.map((p) => `<p style="font-size:16px;line-height:1.5;margin:0 0 12px">${escapeHtml(p)}</p>`).join('\n')}
<div style="background:#FFFFFF;border-radius:12px;padding:16px;margin:20px 0">
<p style="font-size:17px;font-weight:700;margin:0 0 6px">${escapeHtml(opts.event.title)}</p>
${details.map((d) => `<p style="font-size:15px;color:#7A4030;margin:0 0 4px">${escapeHtml(d)}</p>`).join('\n')}
</div>
<p style="margin:0 0 28px"><a href="${escapeHtml(opts.event.url)}" style="display:inline-block;background:#C84A26;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px">${escapeHtml(linkLabel)}</a></p>
<p style="font-size:13px;color:#7A4030;line-height:1.5">${escapeHtml(footer)}</p>
</div></body></html>`;

  return { to: opts.to, subject, text, html, attachments: opts.attachments };
}

/** For notifications about people, communities or moderation: a few sentences and one link. */
export function plainEmail(opts: {
  to: string;
  subject: string;
  paragraphs: string[];
  link: { label: string; url: string };
  settingsUrl: string;
}): Email {
  const footer = t('email.footer', { settingsUrl: opts.settingsUrl });
  const text = [...opts.paragraphs, '', `${opts.link.label}: ${opts.link.url}`, '', footer].join(
    '\n',
  );
  const html = `<!doctype html><html><body style="margin:0;background:#FFF8F4;font-family:Helvetica,Arial,sans-serif;color:#2D1608">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="font-weight:700;font-size:18px;margin:0 0 24px">Outpost</p>
${opts.paragraphs.map((p) => `<p style="font-size:16px;line-height:1.5;margin:0 0 12px">${escapeHtml(p)}</p>`).join('\n')}
<p style="margin:20px 0 28px"><a href="${escapeHtml(opts.link.url)}" style="display:inline-block;background:#C84A26;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px">${escapeHtml(opts.link.label)}</a></p>
<p style="font-size:13px;color:#7A4030;line-height:1.5">${escapeHtml(footer)}</p>
</div></body></html>`;
  return { to: opts.to, subject: opts.subject, text, html };
}
