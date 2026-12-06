import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: string;
}

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
}

export interface EmailSender {
  send(email: Email): Promise<void>;
}

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

function encodeHeader(value: string): string {
  // RFC 2047 so names and titles with accents survive.
  return /^[\x20-\x7e]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function base64Lines(text: string): string {
  return (
    Buffer.from(text, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g)
      ?.join('\r\n') ?? ''
  );
}

/** A multipart MIME message: text and HTML alternatives, plus attachments. */
export function buildMime(email: Email, from: string): string {
  const mixed = `mixed-${randomUUID()}`;
  const alt = `alt-${randomUUID()}`;
  const parts = [
    `From: ${from}`,
    `To: ${email.to}`,
    `Subject: ${encodeHeader(email.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
    '',
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(email.text),
    `--${alt}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(email.html),
    `--${alt}--`,
  ];
  for (const a of email.attachments ?? []) {
    parts.push(
      `--${mixed}`,
      `Content-Type: ${a.contentType}; charset=UTF-8; name="${a.filename}"`,
      `Content-Disposition: attachment; filename="${a.filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(a.content),
    );
  }
  parts.push(`--${mixed}--`, '');
  return parts.join('\r\n');
}

/** Amazon SES (v2 API) with a raw MIME message, so attachments work. */
export class SesEmailSender implements EmailSender {
  private readonly client: SESv2Client;

  constructor(
    region: string,
    private readonly from: string,
  ) {
    this.client = new SESv2Client({ region });
  }

  async send(email: Email): Promise<void> {
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.from,
        Destination: { ToAddresses: [email.to] },
        Content: { Raw: { Data: Buffer.from(buildMime(email, this.from)) } },
      }),
    );
  }
}

/**
 * No email service yet (local development, or before SES is set up): write
 * each message to .mail/ as an .eml file you can open in any mail app.
 */
export class FileEmailSender implements EmailSender {
  constructor(
    private readonly dir: string,
    private readonly log: (message: string) => void,
  ) {}

  async send(email: Email): Promise<void> {
    mkdirSync(this.dir, { recursive: true });
    const file = join(
      this.dir,
      `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.eml`,
    );
    writeFileSync(file, buildMime(email, 'Outpost <no-reply@localhost>'));
    this.log(`Email to ${email.to} ("${email.subject}") written to ${file}`);
  }
}
