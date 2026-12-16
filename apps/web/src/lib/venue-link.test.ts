import { describe, expect, it } from 'vitest';
import {
  doneMessageKey,
  errorMessageKey,
  pickDone,
  pickError,
  readSubmit,
  stateLine,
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
    ]);
    expect(
      stateLine({ state: 'accepted', answeredAt: '2027-01-15T02:00:00.000Z' }, when).vars,
    ).toEqual({
      when: 'Jan 15, 7:00 p.m.',
    });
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
    expect(doneMessageKey('not_us')).toBe('venueAnswer.done.not_us');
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

  it('reads a withdrawal and a flag', () => {
    expect(readSubmit(form({ op: 'withdraw' }))).toEqual({ op: 'withdraw', note: undefined });
    expect(readSubmit(form({ op: 'flag', kind: 'stop_emails' }))).toEqual({
      op: 'flag',
      kind: 'stop_emails',
    });
  });
});
