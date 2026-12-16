import { MediaPurpose } from '../generated/prisma/enums.js';
import { sweptPurposes, UNUSED_PHOTO_SWEEP } from './purge.js';

describe('which photos housekeeping may purge when nothing shows them', () => {
  it('lists every kind of photo, so a new kind is decided on before it can be swept', () => {
    // A kind added to the schema (a recap, say) fails here, and in the type of
    // UNUSED_PHOTO_SWEEP, until someone adds it there as swept or not swept.
    expect(Object.keys(UNUSED_PHOTO_SWEEP).sort()).toEqual(Object.values(MediaPurpose).sort());
  });

  it('sweeps only avatars, event covers and community covers', () => {
    expect(sweptPurposes().sort()).toEqual(['avatar', 'community_cover', 'event_cover']);
  });
});
