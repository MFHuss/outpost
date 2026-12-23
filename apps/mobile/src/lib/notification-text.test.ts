import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import {
  notificationLabel,
  notificationPath,
  notificationText,
  pathFromPushData,
} from './notification-text';

const n = (
  kind: Schemas['NotificationDto']['kind'],
  payload: Partial<Schemas['NotificationPayloadDto']> = {},
) =>
  ({
    id: '1',
    kind,
    read: false,
    createdAt: '2026-10-01T16:00:00Z',
    payload: { eventSlug: 'pottery-night', eventTitle: 'Pottery night', ...payload },
  }) as Schemas['NotificationDto'];

describe('notificationLabel', () => {
  it('tells unread rows from read ones, which look different but read the same', () => {
    const row = n('reminder', { when: '24h' });
    expect(notificationLabel(row, 'Oct 1')).toBe('New: Pottery night is tomorrow, Oct 1');
    expect(notificationLabel({ ...row, read: true }, 'Oct 1')).toBe(
      'Pottery night is tomorrow, Oct 1',
    );
  });
});

describe('notificationText', () => {
  it('words each kind', () => {
    expect(notificationText(n('join_request', { personName: 'Amrit' }))).toBe(
      'Amrit asked to join Pottery night',
    );
    expect(notificationText(n('reminder', { when: '2h' }))).toBe(
      'Pottery night starts in about 2 hours',
    );
    expect(notificationText(n('reminder', { when: '24h' }))).toBe('Pottery night is tomorrow');
  });

  it('words the paid-event kinds, and gives a kind it does not know a plain line', () => {
    expect(notificationText(n('payment_not_happening'))).toBe(
      "Pottery night isn't happening. Nobody was charged.",
    );
    // An offer can last from 15 minutes to 2 hours (G003): no fixed duration.
    const offer = notificationText(n('waitlist_offer'));
    expect(offer).toContain('Pottery night');
    expect(offer).not.toMatch(/\d+\s*(hour|minute)/);
    expect(notificationText(n('from_a_newer_api' as Schemas['NotificationDto']['kind']))).toBe(
      "There's an update about Pottery night.",
    );
    expect(
      notificationText(
        n('from_a_newer_api' as Schemas['NotificationDto']['kind'], { eventTitle: undefined }),
      ),
    ).toBe('You have a new update.');
  });

  it('words the late payment kinds without saying the event is on', () => {
    expect(notificationText(n('payment_charged'))).toBe('Your card was charged for Pottery night.');
    expect(notificationText(n('payment_not_charged'))).toBe(
      "Your payment for Pottery night didn't go through. You weren't charged.",
    );
    expect(notificationText(n('payment_refund_returned'))).toBe(
      "Your refund for Pottery night didn't go through. We'll contact you about it.",
    );
    expect(notificationText(n('waitlist_offer_expired'))).toBe(
      'Your offer of a spot at Pottery night ran out.',
    );
  });

  it('says the card was declined when that is why the spot went', () => {
    expect(notificationText(n('payment_spot_released', { paymentDeclined: true }))).toBe(
      t('inbox.paymentSpotDeclined', { title: 'Pottery night' }),
    );
    expect(notificationText(n('payment_spot_released'))).toBe(
      t('inbox.paymentSpotReleased', { title: 'Pottery night' }),
    );
  });

  it('says nothing about money while the payment is being checked', () => {
    for (const kind of [
      'payment_spot_released',
      'payment_not_charged',
      'payment_not_happening',
    ] as const) {
      const line = notificationText(n(kind, { paymentChecking: true }));
      expect(line).toContain("We're still checking whether your payment went through.");
      expect(line).not.toMatch(/charged/);
    }
  });

  it('names the venue and what happened, and opens the manage screen', () => {
    const row = n('venue_booking', { venueName: "Vern's Hall", venueNotice: 'no' });
    expect(notificationText(row)).toBe(
      "⁨Vern's Hall⁩ can't host ⁨Pottery night⁩. Pick another place or call them.",
    );
    expect(notificationPath(row)).toBe('/e/pottery-night/manage');
    expect(notificationText(n('venue_booking'))).toBe('About the venue for Pottery night');
  });

  it('tells a host how go/no-go went, and opens the manage screen', () => {
    const on = n('host_happening', { peopleIn: 6 });
    expect(notificationText(on)).toBe('Pottery night is happening. 6 people are in.');
    expect(notificationPath(on)).toBe('/e/pottery-night/manage');
    const off = n('host_not_happening');
    expect(notificationText(off)).toContain('Nobody was charged');
    expect(notificationPath(off)).toBe('/e/pottery-night/manage');
  });

  it('words a data copy that is ready, and opens the Your data screen', () => {
    const copy = n('data_export_ready', { eventSlug: undefined, eventTitle: undefined });
    expect(notificationText(copy)).not.toBe('');
    expect(notificationPath(copy)).toBe('/your-data');
  });

  it('never names a removed event, whatever the kind (ADR 0056)', () => {
    const removed = { eventSlug: undefined, eventTitle: undefined, eventRemoved: true };
    for (const kind of ['event_cancelled', 'join_request', 'after_event'] as const) {
      expect(notificationText(n(kind, removed))).not.toContain('Pottery');
      expect(notificationText(n(kind, removed))).toBe(
        notificationText(n('event_cancelled', removed)),
      );
      expect(notificationPath(n(kind, removed))).toBeNull();
    }
  });
});

describe('pathFromPushData', () => {
  it('accepts an in-app path or an event slug', () => {
    expect(pathFromPushData({ path: '/e/pottery-night' })).toBe('/e/pottery-night');
    expect(pathFromPushData({ eventSlug: 'pottery-night' })).toBe('/e/pottery-night');
  });

  it('refuses anything that could leave the app', () => {
    expect(pathFromPushData({ path: 'https://evil.example' })).toBeNull();
    expect(pathFromPushData({ path: '//evil.example/x' })).toBeNull();
    expect(pathFromPushData({ eventSlug: '../x' })).toBeNull();
    expect(pathFromPushData(null)).toBeNull();
  });
});

describe('notificationPath', () => {
  it('opens the event for event notices, the person for saves, the community for community notices', () => {
    expect(notificationPath(n('request_approved'))).toBe('/e/pottery-night');
    expect(notificationPath(n('invited', { personName: 'Maya' }))).toBe('/e/pottery-night');
    expect(notificationPath(n('after_event'))).toBe('/e/pottery-night');
    expect(notificationPath(n('new_friend', { personUsername: 'maya' }))).toBe('/u/maya');
    expect(notificationPath(n('saved_you', { personUsername: 'maya' }))).toBe('/u/maya');
    expect(
      notificationPath(
        n('community_approved', { communitySlug: 'run-club', eventSlug: undefined }),
      ),
    ).toBe('/c/run-club');
    expect(
      notificationPath(n('community_request', { communitySlug: 'run-club', eventSlug: undefined })),
    ).toBe('/c/run-club/members');
  });

  it('falls back to your people when a save notice has no username, and opens nothing for a warning', () => {
    expect(notificationPath(n('saved_you', { personUsername: undefined }))).toBe('/people');
    expect(notificationPath(n('warning'))).toBeNull();
  });

  it('a community event opens the event, or the community if only that is named', () => {
    expect(notificationPath(n('community_event', { communitySlug: 'run-club' }))).toBe(
      '/e/pottery-night',
    );
    expect(
      notificationPath(n('community_event', { communitySlug: 'run-club', eventSlug: undefined })),
    ).toBe('/c/run-club');
  });
});

describe('push paths from the worker', () => {
  it('opens the app routes the worker sends', () => {
    expect(pathFromPushData({ path: '/u/maya' })).toBe('/u/maya');
    expect(pathFromPushData({ path: '/c/run-club-k3m9qa/members' })).toBe(
      '/c/run-club-k3m9qa/members',
    );
    expect(pathFromPushData({ path: '/c/run-club-k3m9qa' })).toBe('/c/run-club-k3m9qa');
  });

  it('maps the web paths that differ, and drops web-only pages', () => {
    expect(pathFromPushData({ path: '/you/settings' })).toBe('/settings');
    // The ready push's path (worker/notifier.ts dataExportReady).
    expect(pathFromPushData({ path: '/you/settings/your-data' })).toBe('/your-data');
    expect(pathFromPushData({ path: '/you/people' })).toBe('/people');
    expect(pathFromPushData({ path: '/e/pottery-night/manage' })).toBe('/e/pottery-night/manage');
    // Payment and cancellation pushes for a page the person can't open send /plans.
    expect(pathFromPushData({ path: '/plans' })).toBe('/plans');
    expect(pathFromPushData({ path: '/plans?tab=past' })).toBe('/plans?tab=past');
    // Web-only pages open nothing rather than a "not found" screen.
    expect(pathFromPushData({ path: '/help/guidelines' })).toBeNull();
    expect(pathFromPushData({ path: '/admin' })).toBeNull();
  });

  it('opens the recap screens (ADR 0050)', () => {
    expect(pathFromPushData({ path: '/e/pottery-night/photos' })).toBe('/e/pottery-night/photos');
    expect(pathFromPushData({ path: '/you/photos' })).toBe('/my-photos');
    expect(pathFromPushData({ path: '/e/pottery-night/photos/extra' })).toBeNull();
  });
});

describe('recap notices', () => {
  it('words new photos and each removal, never naming who asked', () => {
    expect(notificationText(n('recap_photos'))).toBe(
      "New photos from Pottery night. If you're in one and don't want to be, you can ask for it to come down.",
    );
    expect(notificationText(n('recap_removed', { reason: 'host' }))).toBe(
      'The host of Pottery night removed a photo you added.',
    );
    expect(notificationText(n('recap_removed', { reason: 'person_in_photo' }))).toBe(
      'Someone in a photo you added from Pottery night asked for it to come down.',
    );
    expect(notificationText(n('recap_removed', { reason: 'moderator' }))).toBe(
      'Outpost removed a photo you added from Pottery night.',
    );
  });

  it('opens the gallery for new photos and your photos for a removal', () => {
    expect(notificationPath(n('recap_photos'))).toBe('/e/pottery-night/photos');
    expect(notificationPath(n('recap_photos', { eventSlug: undefined }))).toBeNull();
    expect(notificationPath(n('recap_removed', { reason: 'host' }))).toBe('/my-photos');
  });

  it('says nothing about a removed event but that it was removed', () => {
    expect(notificationText(n('recap_photos', { eventRemoved: true }))).toBe(
      notificationText(n('after_event', { eventRemoved: true })),
    );
  });
});
