import { describe, expect, it } from 'vitest';
import { eventInputSchema, eventUpdateSchema, seriesUpdateSchema } from './events.js';

// The host's three optional texts (ADR 0062): the host's note, the arrival note
// and how the day goes.
const { hostNote, arrivalNote, dayPlan } = eventInputSchema.shape;
const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? [] : r.error!.issues.map((i) => i.message);

describe('host note and arrival note', () => {
  it('keeps the limits after tidying', () => {
    expect(hostNote.parse(`  ${'a'.repeat(80)}  `)).toHaveLength(80);
    expect(messages(hostNote.safeParse('a'.repeat(81)))).toEqual(['errors.event.hostNoteLong']);
    expect(arrivalNote.parse('a'.repeat(280))).toHaveLength(280);
    expect(messages(arrivalNote.safeParse('a'.repeat(281)))).toEqual([
      'errors.event.arrivalNoteLong',
    ]);
  });

  it('folds line breaks and drops direction overrides', () => {
    expect(hostNote.parse('New here?\r\nCome \u202eanyway')).toBe('New here? Come anyway');
    expect(arrivalNote.parse('Buzz 12.\n\nBlue door.')).toBe('Buzz 12. Blue door.');
  });

  it('stores an empty value as null, and leaves out what was not sent', () => {
    for (const field of [hostNote, arrivalNote, dayPlan]) {
      expect(field.parse(' \n ')).toBeNull();
      expect(field.parse('\u202e')).toBeNull();
      // Only characters that show as blank: joiners, zero-width spaces, fillers.
      expect(field.parse('\u200b\u200d \u2060\n\u3164')).toBeNull();
      expect(field.parse(null)).toBeNull();
      expect(field.parse(undefined)).toBeUndefined();
    }
    expect('arrivalNote' in eventUpdateSchema.parse({ title: 'Bowness run' })).toBe(false);
  });

  it('refuses a link, also one split by a character that shows nothing', () => {
    for (const link of ['See https://example.com', 'www.example.ca', 'exam\u200bple.com']) {
      expect(messages(hostNote.safeParse(link))).toEqual(['errors.event.noLinks']);
      expect(messages(arrivalNote.safeParse(link))).toEqual(['errors.event.noLinks']);
      expect(messages(dayPlan.safeParse(`6:30 p.m. Meet\n${link}`))).toEqual([
        'errors.event.noLinks',
      ]);
    }
    // An ordinary time or address is not one.
    expect(arrivalNote.parse('Side door on 9 Ave S.E. at 6.30 p.m. Ring 2.')).toBeTruthy();
  });
});

describe('how the day goes', () => {
  it('tidies each line and drops the empty ones', () => {
    expect(dayPlan.parse(' 9:00 Meet \r\n\r\n10:00\tWalk\u2028 12:00 Lunch ')).toBe(
      '9:00 Meet\n10:00 Walk\n12:00 Lunch',
    );
  });

  it('takes 6 lines of 60 characters and no more', () => {
    const line = 'a'.repeat(60);
    const full = Array(6).fill(line).join('\n');
    expect(dayPlan.parse(full)).toBe(full);
    expect(messages(dayPlan.safeParse(`${full}\nb`))).toEqual(['errors.event.dayPlanLong']);
    expect(messages(dayPlan.safeParse(`${line}a`))).toEqual(['errors.event.dayPlanLong']);
  });
});

it('refuses far too long a text at once, without reading it for links', () => {
  const huge = 'a-'.repeat(100_000);
  for (const [field, message] of [
    [hostNote, 'errors.event.hostNoteLong'],
    [arrivalNote, 'errors.event.arrivalNoteLong'],
    [dayPlan, 'errors.event.dayPlanLong'],
  ] as const) {
    const started = performance.now();
    expect(messages(field.safeParse(huge))).toEqual([message]);
    // The length is the only answer: the link check did not run.
    expect(messages(field.safeParse(`https://example.com/${huge}`))).toEqual([message]);
    expect(performance.now() - started).toBeLessThan(500);
  }
});

it('a series edit takes the same three, with the same rules', () => {
  expect(
    seriesUpdateSchema.parse({ hostNote: ' Hi ', arrivalNote: '', dayPlan: 'a\n\nb' }),
  ).toEqual({ hostNote: 'Hi', arrivalNote: null, dayPlan: 'a\nb' });
  expect(seriesUpdateSchema.safeParse({ hostNote: 'example.com' }).success).toBe(false);
});
