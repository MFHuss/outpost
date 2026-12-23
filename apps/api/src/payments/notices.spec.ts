import { readFileSync } from 'node:fs';
import { resources, t } from '@outpost/i18n';
import { describe, expect, it, vi } from 'vitest';
import { CHECKABLE_NOTICES, PAYMENT_NOTICES } from '../outbox/messages.js';
import { COPY, noticeTime } from './notices.js';

// The email said an hour earlier than the page on a runtime with old time zone data (ADR 0035).
describe('the time in a payment notice', () => {
  const at = new Date('2026-12-24T11:50:00Z');

  it('is Calgary time, UTC-6 all year', () => {
    expect(noticeTime(at, 'America/Edmonton')).toMatch(/^Thu,? 5:50 a\.m\.$/);
  });

  it("does not ask the runtime for Calgary's rule", () => {
    const asked: (string | undefined)[] = [];
    const real = Intl.DateTimeFormat;
    const spy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale, options) {
      asked.push(options?.timeZone);
      return new real(locale, options);
    } as typeof Intl.DateTimeFormat);
    noticeTime(at, 'America/Edmonton');
    spy.mockRestore();
    expect(asked).toEqual(['UTC']);
  });
});

// Review of #88, round 3: a guest notice that says nobody was charged must have a
// "still checking" wording, used while one of their payments is being checked.
// Review of #106, point 8: any wording of it, not only "weren't charged".
const SAYS_NOT_CHARGED =
  /\b(weren't|wasn't|isn't|aren't|won't|will not|not|(has|have|had)n't|nobody|no one|nothing)\b[^.]{0,20}?\bcharged\b/i;

describe('the "not charged" pattern', () => {
  it.each([
    "You weren't charged.",
    'Nothing was charged.',
    'Nobody was charged.',
    'You have not been charged.',
    "You haven't been charged.",
    "Your card hasn't been charged.",
    'Nothing is charged.',
    'Nobody has been charged.',
    "You won't be charged.",
    'No one was charged.',
    'Nothing has been charged.',
  ])('finds "%s"', (text) => expect(text).toMatch(SAYS_NOT_CHARGED));

  it.each([
    "We're still checking whether your payment went through.",
    'You were charged $18.00.',
    "We'll charge your card when the event is confirmed.",
  ])('leaves "%s" alone', (text) => expect(text).not.toMatch(SAYS_NOT_CHARGED));
});

describe('payment notices that say nobody was charged', () => {
  it('are all checkable, with a "still checking" text that says nothing about money', () => {
    for (const notice of PAYMENT_NOTICES) {
      const copy = COPY[notice];
      if (copy.to !== 'attendee' || notice.startsWith('checked_')) continue;
      if (!SAYS_NOT_CHARGED.test(t(copy.body)) && !SAYS_NOT_CHARGED.test(t(copy.subject))) {
        continue;
      }
      expect(CHECKABLE_NOTICES, notice).toContain(notice);
      expect(copy.checking, notice).toBeDefined();
      expect(t(copy.checking!), notice).not.toMatch(SAYS_NOT_CHARGED);
      expect(t(copy.checkingSubject ?? copy.subject), notice).not.toMatch(SAYS_NOT_CHARGED);
    }
  });

  it('every checkable notice has its "still checking" text', () => {
    for (const notice of CHECKABLE_NOTICES) expect(COPY[notice].checking, notice).toBeDefined();
  });
});

// The inbox rows the web and mobile apps show for payment notices.
describe('inbox texts in the apps that say nobody was charged', () => {
  const inbox = resources.en.translation.inbox as Record<string, string>;
  const apps = [
    '../../../web/src/app/(app)/notifications/page.tsx',
    '../../../mobile/src/lib/notification-text.ts',
  ].map((path) => [path, readFileSync(new URL(path, import.meta.url), 'utf8')] as const);
  const saying = Object.keys(inbox).filter(
    (key) =>
      key.startsWith('payment') && !key.endsWith('Checking') && SAYS_NOT_CHARGED.test(inbox[key]!),
  );

  // The same row as "spot released", so the same text while it is being checked.
  const checkingKey = (key: string) =>
    key === 'paymentSpotDeclined' ? 'paymentSpotReleasedChecking' : `${key}Checking`;

  it('are found', () => expect(saying.length).toBeGreaterThan(0));

  it('each have a "still checking" text that says nothing about money', () => {
    for (const key of saying) {
      expect(inbox[checkingKey(key)], key).toBeDefined();
      expect(inbox[checkingKey(key)], key).not.toMatch(SAYS_NOT_CHARGED);
    }
  });

  it('each app shows that text while the payment is being checked', () => {
    for (const key of saying) {
      for (const [path, source] of apps) {
        expect(source, `${path}: ${key}`).toContain(`'inbox.${checkingKey(key)}'`);
      }
    }
  });
});
