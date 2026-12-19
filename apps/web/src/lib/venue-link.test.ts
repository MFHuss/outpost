import { describe, expect, it } from 'vitest';
import {
  doneMessageKey,
  errorMatches,
  errorMessageKey,
  isolate,
  pickDone,
  pickError,
  readSubmit,
  stateLine,
  type VenueLinkView,
} from './venue-link';

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe('stateLine', () => {
  const when = () => 'Jan 15, 7:00 p.m.';
  it('has a line for every state the API sends', () => {
    const keys = (
      [
        'open',
        'accepted',
        'declined',
        'withdrawable',
        'withdrawn',
        'changed',
        'expired',
        'closed',
        'moved',
      ] as const
    ).map((state) => stateLine({ state, answeredAt: '2027-01-15T02:00:00.000Z' }, when).key);
    expect(keys).toEqual([
      'venueAnswer.openTitle',
      'venueAnswer.accepted',
      'venueAnswer.declined',
      'venueAnswer.withdrawable',
      'venueAnswer.withdrawn',
      'venueAnswer.changed',
      'venueAnswer.expired',
      'venueAnswer.closed',
      'venueAnswer.moved',
    ]);
    expect(
      stateLine({ state: 'accepted', answeredAt: '2027-01-15T02:00:00.000Z' }, when).vars,
    ).toEqual({
      when: 'Jan 15, 7:00 p.m.',
    });
  });

  it('gives a no and a flag their own lines, and never says who called a request off', () => {
    const at = '2027-01-15T02:00:00.000Z';
    const key = (state: 'declined' | 'closed', ended: VenueLinkView['ended']) =>
      stateLine({ state, answeredAt: at, ended }, when).key;
    expect(key('declined', 'said_no')).toBe('venueAnswer.saidNo');
    expect(key('declined', 'flagged')).toBe('venueAnswer.flagged');
    expect(key('closed', 'flagged')).toBe('venueAnswer.flagged');
    expect(key('closed', 'called_off')).toBe('venueAnswer.calledOff');
    expect(key('declined', 'emails_stopped')).toBe('venueAnswer.emailsStopped');
    expect(key('declined', 'said_no')).not.toBe(key('declined', 'flagged'));
  });
});

describe('query values', () => {
  it('accepts only codes from the fixed lists', () => {
    expect(pickError('request_changed')).toBe('request_changed');
    expect(pickError('<script>')).toBeNull();
    expect(pickError(['request_changed'])).toBeNull();
    expect(pickError('unauthenticated')).toBeNull();
    expect(pickDone('stop_emails')).toBe('stop_emails');
    expect(pickDone('everything')).toBeNull();
  });

  it('maps every code to a message', () => {
    expect(errorMessageKey('slow_down')).toBe('venueAnswer.slowDown');
    expect(errorMessageKey('answer_too_late')).toBe('errors.api.answer_too_late');
    // The view can't show a flag acted, so its banner claims nothing.
    expect(doneMessageKey('not_us')).toBe('venueAnswer.flagThanks');
    expect(doneMessageKey('stop_emails')).toBe('venueAnswer.flagThanks');
  });

  it('shows an error only where it can still apply', () => {
    expect(errorMatches('already_answered', 'accepted')).toBe(true);
    expect(errorMatches('already_answered', 'open')).toBe(false);
    expect(errorMatches('request_changed', 'changed')).toBe(true);
    expect(errorMatches('request_changed', 'closed')).toBe(false);
    expect(errorMatches('answer_too_late', 'expired')).toBe(true);
    expect(errorMatches('answer_too_late', 'open')).toBe(false);
    expect(errorMatches('note_has_link', 'open')).toBe(true);
    expect(errorMatches('note_has_link', 'declined')).toBe(false);
    expect(errorMatches('generic', 'closed')).toBe(true);
  });
});

describe('isolate', () => {
  it('wraps text from others in a first-strong isolate', () => {
    expect(isolate('‮Vern')).toBe('⁨‮Vern⁩');
  });
});

describe('readSubmit', () => {
  it('reads an answer, keeping a reason only with a no', () => {
    expect(
      readSubmit(form({ op: 'answer', answer: 'no', reason: 'too_big', note: ' Sorry ' })),
    ).toEqual({
      op: 'answer',
      answer: 'no',
      reason: 'too_big',
      note: 'Sorry',
    });
    expect(readSubmit(form({ op: 'answer', answer: 'yes', reason: 'too_big' }))).toEqual({
      op: 'answer',
      answer: 'yes',
      reason: undefined,
      note: undefined,
    });
  });

  it('refuses anything it does not know', () => {
    expect(readSubmit(form({ op: 'answer', answer: 'maybe' }))).toBeNull();
    expect(readSubmit(form({ op: 'flag', kind: 'delete_host' }))).toBeNull();
    expect(readSubmit(form({ op: 'staff_answer' }))).toBeNull();
    expect(readSubmit(form({}))).toBeNull();
  });

  it('folds a note to one line before it is measured', () => {
    // 279 characters and a line break as a textarea posts it: 281 raw, 280 folded.
    const note = `${'a'.repeat(139)}\r\n${'b'.repeat(140)}`;
    const read = readSubmit(form({ op: 'withdraw', note }));
    expect(read).toEqual({ op: 'withdraw', note: `${'a'.repeat(139)} ${'b'.repeat(140)}` });
    expect(read && 'note' in read && read.note?.length).toBe(280);
  });

  it('reads a withdrawal and a flag', () => {
    expect(readSubmit(form({ op: 'withdraw' }))).toEqual({ op: 'withdraw', note: undefined });
    expect(readSubmit(form({ op: 'flag', kind: 'stop_emails' }))).toEqual({
      op: 'flag',
      kind: 'stop_emails',
    });
  });
});
