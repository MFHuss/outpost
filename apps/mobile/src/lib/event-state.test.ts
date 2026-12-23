import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import {
  badgeFor,
  eventShareUrl,
  eventState,
  isJoinableNow,
  showsNoChargeNotice,
  socialState,
  spotsStatus,
} from './event-state';

type Detail = Schemas['EventDetailDto'];

function event(
  overrides: Partial<Omit<Detail, 'viewer'>> & { viewer?: Partial<Detail['viewer']> } = {},
): Detail {
  const { viewer, ...rest } = overrides;
  return {
    id: 'e1',
    slug: 'thursday-pickup-soccer-ab12',
    title: 'Thursday pickup soccer',
    startsAt: '2026-10-08T00:30:00Z',
    startsAtLocal: '2026-10-07T18:30:00-06:00',
    endsAt: '2026-10-08T02:30:00Z',
    endsAtLocal: '2026-10-07T20:30:00-06:00',
    timezone: 'America/Edmonton',
    status: 'open',
    visibility: 'open',
    placeName: 'Shouldice Athletic Park',
    cityName: 'Calgary',
    spots: { taken: 6, min: 8, max: 14, open: 8 },
    tags: [],
    host: { displayName: 'Priya', username: 'priya' },
    recurring: false,
    description: '',
    place: null,
    locationReveal: 'public',
    going: { count: 6, named: [{ displayName: 'Sam', username: 'sam' }] },
    cancelReason: null,
    inviteLinkToken: null,
    pendingRequests: 0,
    venueId: null,
    repeat: 'none',
    ...rest,
    viewer: { role: 'none', participationStatus: null, wasThere: false, ...viewer },
  } as Detail;
}

const before = new Date('2026-10-07T12:00:00Z');

describe('eventState', () => {
  it('signed out on an open event: sign in to join', () => {
    expect(eventState(event(), false, before).panel).toEqual({ kind: 'signInToJoin' });
  });

  it('signed in: join, or ask to join for approval events', () => {
    expect(eventState(event(), true, before).panel).toEqual({ kind: 'join', mode: 'open' });
    expect(eventState(event({ visibility: 'approval' }), true, before).panel).toEqual({
      kind: 'join',
      mode: 'approval',
    });
  });

  it("shows the person's own state", () => {
    const going = event({ viewer: { role: 'participant', participationStatus: 'going' } });
    expect(eventState(going, true, before).panel.kind).toBe('going');
    const requested = event({ viewer: { role: 'participant', participationStatus: 'requested' } });
    expect(eventState(requested, true, before).panel.kind).toBe('requested');
    expect(eventState(event({ viewer: { role: 'host' } }), true, before).panel.kind).toBe(
      'hosting',
    );
  });

  it('full events cannot be joined', () => {
    const full = event({ spots: { taken: 14, min: 8, max: 14, open: 0 } });
    expect(eventState(full, true, before).panel.kind).toBe('full');
  });

  it('started and cancelled events get a banner and no join button', () => {
    const after = new Date('2026-10-08T01:00:00Z');
    const started = eventState(event(), true, after);
    expect(started.banner).toBe('Already started');
    expect(started.panel.kind).toBe('none');
    const cancelled = eventState(event({ status: 'cancelled_by_host' }), true, before);
    expect(cancelled.banner).toBe('Cancelled by the host');
    expect(cancelled.panel.kind).toBe('none');
  });

  it('a called-off event with too few people has a banner for everyone, signed in or not', () => {
    const e = event({ status: 'not_happening' });
    for (const signedIn of [true, false]) {
      const state = eventState(e, signedIn, before);
      expect(state.banner).toBeTruthy();
      expect(state.banner).not.toBe(
        eventState(event({ status: 'cancelled_by_host' }), true, before).banner,
      );
      expect(state.panel.kind).toBe('none');
    }
  });

  it('counts people going quietly', () => {
    expect(eventState(event(), true, before).quietCount).toBe(5);
    expect(eventState(event(), true, before).moreCount).toBe(0);
  });

  it('calls the rest of a cut-short list "more", never quiet (G019)', () => {
    const named = Array.from({ length: 30 }, (_, i) => ({
      displayName: `P${i}`,
      username: `p${i}`,
    }));
    const big = event({ going: { count: 45, named, more: 15 } } as never);
    expect(eventState(big, true, before)).toMatchObject({ moreCount: 15, quietCount: 0 });
  });
});

describe('a cancelled event', () => {
  it('offers nothing and does not say the person is in', () => {
    const going = event({
      status: 'cancelled_by_host',
      viewer: { role: 'participant', participationStatus: 'going' },
    });
    const s = eventState(going, true, before);
    expect(s.panel).toEqual({ kind: 'none' });
    expect(s.calledOff).toBe(true);
    expect(socialState(going, true, before).canGoQuietly).toBe(false);
  });
});

describe('what an event still offers', () => {
  const soon = '2026-12-13T18:00:00Z';
  const past = '2026-12-11T18:00:00Z';
  const now = new Date('2026-12-12T18:00:00Z');
  it('offers joining only to an open or confirmed event that has not started', () => {
    expect(isJoinableNow({ status: 'open', startsAt: soon }, now)).toBe(true);
    expect(isJoinableNow({ status: 'open', startsAt: past }, now)).toBe(false);
    expect(isJoinableNow({ status: 'completed', startsAt: soon }, now)).toBe(false);
    expect(isJoinableNow({ status: 'cancelled_by_host', startsAt: soon }, now)).toBe(false);
  });
  it('promises no charge only while the event is open', () => {
    expect(showsNoChargeNotice({ status: 'open', startsAt: soon }, now)).toBe(true);
    expect(showsNoChargeNotice({ status: 'confirmed', startsAt: soon }, now)).toBe(false);
    expect(showsNoChargeNotice({ status: 'completed', startsAt: past }, now)).toBe(false);
  });
  it('a closed spots line says neither full nor spots left', () => {
    expect(spotsStatus({ taken: 10, min: 8, max: 10 }, 'free', true).status).toBe('');
  });
});

describe('spotsStatus', () => {
  it('free events show room left, never a percentage', () => {
    const s = spotsStatus({ taken: 6, min: 8, max: 8 });
    expect(s.label).toBe('6 of 8 in');
    expect(s.status).toBe('2 spots left');
  });

  it('threshold events say how many more are needed', () => {
    expect(spotsStatus({ taken: 6, min: 8, max: 10 }, 'threshold').status).toBe(
      'It happens if 2 more join',
    );
    expect(spotsStatus({ taken: 8, min: 8, max: 10 }, 'threshold').happening).toBe(true);
  });

  it('only events with a waitlist offer one when full (free events have none)', () => {
    const fullSpots = { taken: 10, min: 8, max: 10 };
    expect(spotsStatus(fullSpots).status).toBe('Full');
    expect(spotsStatus(fullSpots, 'free', false, false).status).toBe('Full');
    expect(spotsStatus(fullSpots, 'threshold').status).toBe('Full, join the waitlist');
    // A paid event past its minimum is shown in free mode but still has a waitlist.
    expect(spotsStatus(fullSpots, 'free', false, true).status).toBe('Full, join the waitlist');
  });
});

describe('badgeFor and share links', () => {
  it('puts the most useful status on the card', () => {
    expect(badgeFor(event({ viewer: { role: 'host' } }), before)?.label).toBe("You're hosting");
    expect(badgeFor(event(), before)).toBeNull();
    expect(
      badgeFor(
        event({ viewer: { role: 'participant', participationStatus: 'waitlisted' } }),
        before,
      )?.tone,
    ).toBe('muted');
  });

  it('adds the invite token for invite-only events', () => {
    expect(eventShareUrl('https://outpost.example/', event())).toBe(
      'https://outpost.example/e/thursday-pickup-soccer-ab12',
    );
    expect(
      eventShareUrl(
        'https://outpost.example',
        event({ visibility: 'invite_link', inviteLinkToken: 'tok' }),
      ),
    ).toBe('https://outpost.example/e/thursday-pickup-soccer-ab12?invite=tok');
  });
});

describe('socialState', () => {
  const now = new Date('2026-10-07T12:00:00Z');
  const past = new Date('2026-10-09T12:00:00Z');

  it('hosts can invite before the event, guests only when the host allows it', () => {
    const host = event({
      viewer: { role: 'host', participationStatus: null },
      guestsCanInvite: false,
    });
    expect(socialState(host, true, now).canInvite).toBe(true);
    const guest = (guestsCanInvite: boolean) =>
      event({ viewer: { role: 'none', participationStatus: 'going' }, guestsCanInvite });
    expect(socialState(guest(true), true, now).canInvite).toBe(true);
    expect(socialState(guest(false), true, now).canInvite).toBe(false);
    expect(socialState(guest(true), false, now).canInvite).toBe(false);
  });

  it('nobody invites once it has started', () => {
    const host = event({ viewer: { role: 'host', participationStatus: null } });
    expect(socialState(host, true, past).canInvite).toBe(false);
  });

  it('the after-event panel is for people the API says were there (OQ-21)', () => {
    const there = event({
      status: 'completed',
      viewer: { role: 'none', participationStatus: 'attended', wasThere: true },
    });
    expect(socialState(there, true, now).wasThere).toBe(true);
    expect(socialState(there, false, now).wasThere).toBe(false);
    // A paid spot still `going` on a finished event: the payment was never captured.
    const unpaid = event({
      status: 'completed',
      price: {
        allInCents: 1650,
        priceCents: 1500,
        serviceFeeCents: 150,
        refundPolicy: 'full_until_48h',
        currency: 'CAD',
        goNoGoAt: null,
      },
      viewer: { role: 'none', participationStatus: 'going', wasThere: false },
    });
    expect(socialState(unpaid, true, now).wasThere).toBe(false);
    expect(socialState(unpaid, true, past).wasThere).toBe(false);
  });

  it('a spot still going on a finished event says nothing about being in', () => {
    const unpaid = event({
      status: 'completed',
      viewer: { role: 'participant', participationStatus: 'going' },
    });
    expect(badgeFor(unpaid, now)?.label).toBe('Ended');
    const live = event({ viewer: { role: 'participant', participationStatus: 'going' } });
    expect(badgeFor(live, now)?.label).toBe("You're in");
    const went = event({
      status: 'completed',
      viewer: { role: 'participant', participationStatus: 'attended', wasThere: true },
    });
    expect(badgeFor(went, past)?.label).toBe('You went');
  });

  it('a called-off event or a waitlist place is labelled truthfully', () => {
    const viewer = { role: 'participant', participationStatus: 'going' } as const;
    expect(badgeFor(event({ status: 'not_happening', viewer }), now)?.label).toBe('Not happening');
    expect(
      badgeFor(event({ viewer: { role: 'participant', participationStatus: 'waitlisted' } }), now)
        ?.label,
    ).toBe("You're on the waitlist");
    expect(
      badgeFor(event({ viewer: { role: 'participant', participationStatus: 'waitlisted' } }), past)
        ?.label,
    ).toBe('Ended');
  });

  it('going quietly is for guests who are in, before it ends', () => {
    const going = event({ viewer: { role: 'none', participationStatus: 'going' } });
    expect(socialState(going, true, now).canGoQuietly).toBe(true);
    expect(socialState(going, true, past).canGoQuietly).toBe(false);
    const host = event({ viewer: { role: 'host', participationStatus: null } });
    expect(socialState(host, true, now).canGoQuietly).toBe(false);
  });
});
