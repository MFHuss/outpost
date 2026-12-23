import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { decisionProblem, requestsView, withoutRequest } from './join-requests';

const now = new Date('2026-12-22T18:00:00Z');
const event = {
  status: 'open' as const,
  visibility: 'approval' as const,
  startsAt: '2026-12-23T18:00:00Z',
  endsAt: '2026-12-23T20:00:00Z',
  spots: { open: 3 } as Schemas['EventDetailDto']['spots'],
};

describe('requestsView', () => {
  it('shows the section on an approval event, also with nobody waiting', () => {
    expect(requestsView(event, 0, now)).toEqual({ canApprove: true, hint: null });
    expect(requestsView(event, 2, now)).toEqual({ canApprove: true, hint: null });
  });

  it('shows nothing on other events, or once an event with no requests is over', () => {
    expect(requestsView({ ...event, visibility: 'open' }, 2, now)).toBeNull();
    expect(requestsView({ ...event, status: 'completed' }, 0, now)).toBeNull();
    expect(requestsView({ ...event, status: 'draft' }, 0, now)).toBeNull();
  });

  it('says it is full but leaves Approve on, because the count can be old', () => {
    const full = { ...event, spots: { ...event.spots, open: 0 } };
    expect(requestsView(full, 1, now)).toEqual({
      canApprove: true,
      hint: { key: 'manage.requestsFull' },
    });
  });

  it.each([
    ['started', { ...event, startsAt: '2026-12-22T17:59:00Z' }],
    ['cancelled', { ...event, status: 'cancelled_by_host' as const }],
    ['finished', { ...event, status: 'completed' as const }],
  ])('offers only Decline once the event has %s', (_, e) => {
    expect(requestsView(e, 1, now)).toEqual({
      canApprove: false,
      hint: { key: 'manage.requestsClosed' },
    });
  });
});

describe('decisionProblem', () => {
  it.each(['request_already_decided', 'request_not_found'])(
    'says the request is not waiting any more for %s, whoever settled it',
    (code) =>
      expect(decisionProblem(code, 'Sam')).toEqual({
        key: 'manage.requestGone',
        values: { name: 'Sam' },
      }),
  );

  it('speaks to the host, not the guest, when the event is full', () => {
    expect(decisionProblem('event_full', 'Sam')).toEqual({ key: 'manage.requestsFull' });
  });

  it('leaves anything else to the usual message', () => {
    expect(decisionProblem('not_event_host', 'Sam')).toBeNull();
    expect(decisionProblem(undefined, 'Sam')).toBeNull();
  });
});

it('withoutRequest drops only the settled one', () => {
  const requests = ['a', 'b'].map((participationId) => ({
    participationId,
  })) as Schemas['JoinRequestDto'][];
  expect(withoutRequest({ requests }, 'a').requests.map((r) => r.participationId)).toEqual(['b']);
});
