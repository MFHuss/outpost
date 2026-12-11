import { buildIcs } from './ics.js';

describe('buildIcs', () => {
  const event = {
    uid: 'abc@outpost',
    title: 'Pickup soccer; bring water, cleats',
    startsAt: new Date('2026-10-08T00:30:00Z'),
    endsAt: new Date('2026-10-08T02:00:00Z'),
    location: 'Shouldice Athletic Park, 1515 Home Rd NW',
  };

  it('writes UTC times and escapes text', () => {
    const ics = buildIcs(event, new Date('2026-09-30T00:00:00Z'));
    expect(ics).toContain('DTSTART:20261008T003000Z');
    expect(ics).toContain('SUMMARY:Pickup soccer\\; bring water\\, cleats');
    expect(ics).toContain('LOCATION:Shouldice Athletic Park\\, 1515 Home Rd NW');
    expect(ics.split('\r\n').at(-1)).toBe('');
  });

  // UTC needs no time zone rules from the calendar app, old or new (ADR 0035).
  it('gives a December Calgary event as a UTC instant with no time zone name', () => {
    const ics = buildIcs({
      ...event,
      startsAt: new Date('2026-12-04T00:30:00Z'), // 6:30 pm in Calgary
      endsAt: new Date('2026-12-04T02:00:00Z'),
    });
    expect(ics).toContain('DTSTART:20261204T003000Z');
    expect(ics).toContain('DTEND:20261204T020000Z');
    expect(ics).not.toContain('TZID');
  });

  it('escapes a lone carriage return, so a title cannot start a new property (API-12)', () => {
    const ics = buildIcs({ ...event, title: 'Trivia\rATTENDEE:mailto:x@example.com' });
    expect(ics).toContain('SUMMARY:Trivia\\nATTENDEE:mailto:x@example.com');
    expect(ics).not.toContain('\rATTENDEE');
  });

  it('folds long lines at 75 octets', () => {
    const ics = buildIcs({ ...event, description: 'x'.repeat(200) });
    for (const line of ics.split('\r\n')) {
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    }
  });

  it('marks cancellations', () => {
    const ics = buildIcs({ ...event, cancelled: true, sequence: 2 });
    expect(ics).toContain('METHOD:CANCEL');
    expect(ics).toContain('STATUS:CANCELLED');
    expect(ics).toContain('SEQUENCE:2');
  });
});
