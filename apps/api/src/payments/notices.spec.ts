import { t } from '@outpost/i18n';
import { describe, expect, it } from 'vitest';
import { CHECKABLE_NOTICES, PAYMENT_NOTICES } from '../outbox/messages.js';
import { COPY } from './notices.js';

// Review of #88, round 3: a guest notice that says nobody was charged must have a
// "still checking" wording, used while one of their payments is being checked.
const SAYS_NOT_CHARGED = /(weren't|wasn't|not|nobody was|nothing (was|has been)) charged/i;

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
