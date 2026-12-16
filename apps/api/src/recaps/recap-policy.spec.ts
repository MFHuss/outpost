import { dimensionsOf } from '../media/image-bytes.js';
import {
  communitySharingAllowed,
  galleryOpen,
  photosOn,
  recapRole,
  recapState,
  seesInCommunity,
  seesInGallery,
  takeDownMode,
  takeDownOutcome,
  uploaderNamed,
  type PolicyEvent,
} from './recap-policy.js';

const now = new Date('2026-12-20T20:00:00Z');
const HOUR = 3600_000;

function event(over: Partial<PolicyEvent> = {}): PolicyEvent {
  return {
    status: 'completed',
    endsAt: new Date(now.getTime() - 2 * HOUR),
    allInPriceCents: 0,
    ageCategory: 'adults',
    photosAllowed: null,
    photosBlockedAt: null,
    visibility: 'open',
    venueId: 'venue',
    removedAt: null,
    hostUserId: 'host',
    cohosts: [{ userId: 'cohost' }],
    sensitive: false,
    community: { status: 'active' },
    ...over,
  };
}

describe('recap policy (ADR 0050)', () => {
  it('turns photos on by default, off for sensitive tags unless the host says so', () => {
    expect(photosOn(event())).toBe(true);
    expect(photosOn(event({ sensitive: true }))).toBe(false);
    expect(photosOn(event({ sensitive: true, photosAllowed: true }))).toBe(true);
    expect(photosOn(event({ photosAllowed: false }))).toBe(false);
    expect(photosOn(event({ ageCategory: 'all_ages', photosAllowed: true }))).toBe(false);
    expect(photosOn(event({ photosBlockedAt: now, photosAllowed: true }))).toBe(false);
  });

  it('opens the gallery only after the event, with photos on and a host active', () => {
    expect(galleryOpen(event(), true, now)).toBe(true);
    expect(galleryOpen(event(), false, now)).toBe(false);
    expect(
      galleryOpen(
        event({ status: 'confirmed', endsAt: new Date(now.getTime() + HOUR) }),
        true,
        now,
      ),
    ).toBe(false);
    expect(galleryOpen(event({ status: 'cancelled_by_host' }), true, now)).toBe(false);
    expect(galleryOpen(event({ removedAt: now }), true, now)).toBe(false);
  });

  it('allows community sharing only for open, public-venue, adult, active, untagged events', () => {
    expect(communitySharingAllowed(event())).toBe(true);
    for (const over of [
      { visibility: 'approval' },
      { visibility: 'invite_link' },
      { venueId: null },
      { ageCategory: 'all_ages' },
      { community: null },
      { community: { status: 'suspended' } },
      { sensitive: true },
    ] as Partial<PolicyEvent>[]) {
      expect(communitySharingAllowed(event(over))).toBe(false);
    }
  });

  it('gives hosts and people who were there a role, and nobody else', () => {
    const free = event();
    expect(recapRole(free, 'host', null, now)).toBe('host');
    expect(recapRole(free, 'cohost', null, now)).toBe('host');
    expect(recapRole(free, 'g', { status: 'attended', paymentState: null }, now)).toBe('guest');
    for (const status of ['going', 'requested', 'waitlisted', 'cancelled', 'declined', 'no_show']) {
      expect(recapRole(free, 'g', { status, paymentState: null }, now)).toBeNull();
    }
    const paid = event({ allInPriceCents: 2500 });
    expect(recapRole(paid, 'g', { status: 'attended', paymentState: 'captured' }, now)).toBe(
      'guest',
    );
    expect(recapRole(paid, 'g', { status: 'going', paymentState: 'captured' }, now)).toBe('guest');
    for (const paymentState of [
      'held',
      'committed',
      'hold_failed',
      'capture_failed',
      'refunded',
      null,
    ]) {
      expect(recapRole(paid, 'g', { status: 'going', paymentState }, now)).toBeNull();
    }
  });

  it('works out the state, first match wins', () => {
    const r = { removedAt: null, heldAt: null };
    expect(
      recapState({ ...r, removedAt: now, heldAt: now }, { moderationStatus: 'approved' }),
    ).toBe('removed');
    expect(recapState(r, { moderationStatus: 'pending' })).toBe('checking');
    expect(recapState(r, { moderationStatus: 'awaiting_upload' })).toBe('checking');
    expect(recapState({ ...r, heldAt: now }, { moderationStatus: 'rejected' })).toBe('rejected');
    expect(recapState({ ...r, heldAt: now }, { moderationStatus: 'approved' })).toBe('held');
    expect(recapState(r, { moderationStatus: 'approved' })).toBe('visible');
  });

  it('shows others only visible photos by active people, and guests none across a block', () => {
    const base = {
      open: true,
      state: 'visible' as const,
      uploaderActive: true,
      blockedWithUploader: false,
    };
    expect(seesInGallery({ ...base, role: 'guest' })).toBe(true);
    expect(seesInGallery({ ...base, role: 'guest', blockedWithUploader: true })).toBe(false);
    expect(seesInGallery({ ...base, role: 'host', blockedWithUploader: true })).toBe(true);
    expect(seesInGallery({ ...base, role: 'host', state: 'held' })).toBe(false);
    expect(seesInGallery({ ...base, role: 'guest', uploaderActive: false })).toBe(false);
    expect(seesInGallery({ ...base, role: 'host', open: false })).toBe(false);
  });

  it('shows community members shared photos after 48 hours, never across a block', () => {
    const base = {
      member: true,
      audience: 'community',
      open: true,
      sharingAllowed: true,
      state: 'visible' as const,
      uploaderActive: true,
      createdAt: new Date(now.getTime() - 49 * HOUR),
      blockedWithUploader: false,
      blockedWithHost: false,
      now,
    };
    expect(seesInCommunity(base)).toBe(true);
    expect(seesInCommunity({ ...base, createdAt: new Date(now.getTime() - 47 * HOUR) })).toBe(
      false,
    );
    expect(seesInCommunity({ ...base, audience: 'guests' })).toBe(false);
    expect(seesInCommunity({ ...base, member: false })).toBe(false);
    expect(seesInCommunity({ ...base, sharingAllowed: false })).toBe(false);
    expect(seesInCommunity({ ...base, blockedWithHost: true })).toBe(false);
    expect(seesInCommunity({ ...base, blockedWithUploader: true })).toBe(false);
  });

  it('names an uploader only where their attendance could be seen, never across a block', () => {
    const base = { uploaderIsHostTeam: false, blocked: false, attendanceVisible: false };
    expect(uploaderNamed({ ...base, viewer: 'guest' })).toBe(false);
    expect(uploaderNamed({ ...base, viewer: 'guest', attendanceVisible: true })).toBe(true);
    expect(uploaderNamed({ ...base, viewer: 'community' })).toBe(false);
    expect(uploaderNamed({ ...base, viewer: 'host' })).toBe(true);
    expect(uploaderNamed({ ...base, viewer: 'host', blocked: true })).toBe(false);
    expect(uploaderNamed({ ...base, viewer: 'guest', uploaderIsHostTeam: true })).toBe(true);
    expect(
      uploaderNamed({ ...base, viewer: 'guest', uploaderIsHostTeam: true, blocked: true }),
    ).toBe(false);
  });

  it('removes at once for the first ten, holds after, and only reports a reviewed photo', () => {
    expect(takeDownMode({ reviewedAt: null })).toBe('now');
    expect(takeDownMode({ reviewedAt: now })).toBe('review');
    expect(takeDownOutcome({ reviewed: false, viewer: 'guest', takedownsOnEvent: 1 })).toBe(
      'removed',
    );
    expect(takeDownOutcome({ reviewed: false, viewer: 'host', takedownsOnEvent: 10 })).toBe(
      'removed',
    );
    expect(takeDownOutcome({ reviewed: false, viewer: 'guest', takedownsOnEvent: 11 })).toBe(
      'held',
    );
    expect(takeDownOutcome({ reviewed: false, viewer: 'community', takedownsOnEvent: 1 })).toBe(
      'held',
    );
    expect(takeDownOutcome({ reviewed: true, viewer: 'guest', takedownsOnEvent: 1 })).toBe(
      'reported',
    );
  });
});

describe('dimensionsOf', () => {
  it('reads a PNG header', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    png.set([0, 0, 6, 0x40, 0, 0, 4, 0xb0], 16);
    expect(dimensionsOf(png, 'image/png')).toEqual({ width: 1600, height: 1200 });
  });

  it('reads the first JPEG frame after other segments, and gives up on junk', () => {
    const jpeg = new Uint8Array([
      0xff,
      0xd8, // SOI
      0xff,
      0xe0,
      0x00,
      0x04,
      0x00,
      0x00, // APP0, length 4
      0xff,
      0xc0,
      0x00,
      0x11,
      0x08,
      0x04,
      0xb0,
      0x06,
      0x40,
      0x03, // SOF0: 1200 x 1600
    ]);
    expect(dimensionsOf(jpeg, 'image/jpeg')).toEqual({ width: 1600, height: 1200 });
    expect(dimensionsOf(new Uint8Array([0xff, 0xd8, 0x00, 0x00, 0x00]), 'image/jpeg')).toBeNull();
    expect(dimensionsOf(new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 0, 0]), 'image/jpeg')).toBeNull();
  });
});
