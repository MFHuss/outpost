import { describe, expect, it } from 'vitest';
import { t } from '@outpost/i18n';
import {
  addPanel,
  addPanelLine,
  altLine,
  audienceChoice,
  audienceLine,
  CHECK_POLL_FOR_MS,
  checkPoll,
  creditLine,
  emptyLine,
  imageFailure,
  oldestChecking,
  REFETCH_GRACE_MS,
  removeConfirm,
  resultShown,
  shownPhoto,
  showsImage,
  stateLine,
  takeDownConfirm,
  takeDownResultLine,
  type Line,
  type Recap,
} from './recap-state';

const say = (l: Line | null) => (l ? t(l.key, l.values) : null);
const sam = { username: 'sam', displayName: 'Sam' } as NonNullable<Recap['uploader']>;

describe('stateLine', () => {
  it('says nothing on a visible photo', () => {
    expect(stateLine({ state: 'visible', removedReason: null })).toBeNull();
  });

  it('words each state the uploader can see', () => {
    expect(say(stateLine({ state: 'checking', removedReason: null }))).toBe(
      'Checking this photo. Only you can see this.',
    );
    expect(say(stateLine({ state: 'rejected', removedReason: null }))).toBe(
      "We couldn't post this photo. It didn't pass our photo check.",
    );
    expect(say(stateLine({ state: 'held', removedReason: null }))).toBe(
      'Hidden while we review it.',
    );
  });

  it('says who took it down by role, never by name', () => {
    expect(say(stateLine({ state: 'removed', removedReason: 'host' }))).toBe(
      'The host removed this photo.',
    );
    expect(say(stateLine({ state: 'removed', removedReason: 'person_in_photo' }))).toBe(
      "Someone asked for this photo to come down because they're in it.",
    );
    expect(say(stateLine({ state: 'removed', removedReason: 'moderator' }))).toBe(
      'Outpost removed this photo after a review.',
    );
    // Not "until they finish a review": the API also says `uploader` when no review waits.
    expect(say(stateLine({ state: 'removed', removedReason: 'uploader' }))).toBe(
      'You deleted this photo.',
    );
    expect(stateLine({ state: 'removed', removedReason: null })).toBeNull();
  });
});

describe('showsImage', () => {
  it('shows an image only for a visible photo with a link', () => {
    expect(showsImage({ state: 'visible', url: 'https://x/a.jpg' })).toBe(true);
    expect(showsImage({ state: 'visible', url: null })).toBe(false);
    expect(showsImage({ state: 'checking', url: 'https://x/a.jpg' })).toBe(false);
  });
});

describe('names', () => {
  it('credits the uploader only when the API names them', () => {
    expect(say(creditLine({ uploader: sam }))).toBe('Photo by Sam');
    expect(say(creditLine({ uploader: null }))).toBe('Someone who was there');
  });

  it('puts the name in the alt text only when it is shown', () => {
    expect(say(altLine({ uploader: sam }, 'Bow River swim'))).toBe(
      'Photo from Bow River swim by Sam',
    );
    expect(say(altLine({ uploader: null }, 'Bow River swim'))).toBe('Photo from Bow River swim');
  });
});

describe('audienceLine', () => {
  it('says who sees it, for the uploader and hosts only', () => {
    expect(audienceLine({ state: 'visible', audience: null, communityFrom: null })).toBeNull();
    expect(say(audienceLine({ state: 'visible', audience: 'guests', communityFrom: null }))).toBe(
      'Seen by people who were there',
    );
    expect(
      say(
        audienceLine({
          state: 'visible',
          audience: 'community',
          communityFrom: { slug: 'yyc-runners', name: 'YYC Runners' },
        }),
      ),
    ).toBe('Seen by people who were there and members of YYC Runners');
  });

  it('says nothing on a photo nobody else sees: removed, held or rejected', () => {
    for (const state of ['removed', 'held', 'rejected'] as const) {
      expect(audienceLine({ state, audience: 'guests', communityFrom: null })).toBeNull();
    }
    expect(
      audienceLine({ state: 'checking', audience: 'guests', communityFrom: null }),
    ).not.toBeNull();
  });

  it('falls back to guests when sharing is no longer allowed', () => {
    expect(
      say(audienceLine({ state: 'visible', audience: 'community', communityFrom: null })),
    ).toBe('Seen by people who were there');
  });
});

describe('addPanel', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const g = { open: true, canAdd: true, remaining: 7, addClosesAt: '2026-12-20T12:00:00Z' };

  it('offers adding with what is left', () => {
    expect(addPanel(g, now)).toEqual({ kind: 'open', remaining: 7, closesAt: g.addClosesAt });
    expect(addPanelLine(addPanel(g, now))).toBeNull();
  });

  it('says photos are off when the gallery is closed', () => {
    const p = addPanel({ ...g, open: false, canAdd: false, remaining: 0 }, now);
    expect(say(addPanelLine(p))).toBe('Photos are off for this event.');
  });

  it('says adding closed after 14 days', () => {
    const p = addPanel({ ...g, canAdd: false, remaining: 0 }, new Date('2026-12-21T00:00:00Z'));
    expect(say(addPanelLine(p))).toBe('Adding photos closed 14 days after the event.');
  });

  it('says you have added all 10', () => {
    const p = addPanel({ ...g, canAdd: false, remaining: 0 }, now);
    expect(say(addPanelLine(p))).toBe("You've added all 10 of your photos.");
  });

  it('says the event is full only when you still have some left', () => {
    const p = addPanel({ ...g, canAdd: false, remaining: 4 }, now);
    expect(say(addPanelLine(p))).toBe('This event has 200 photos, the most it can hold.');
  });
});

describe('audienceChoice', () => {
  it('offers the community only when the API allows it and names it', () => {
    expect(
      audienceChoice({ communityAudienceAllowed: true, communityName: 'YYC Runners' }),
    ).toEqual({ name: 'YYC Runners' });
    expect(
      audienceChoice({ communityAudienceAllowed: false, communityName: 'YYC Runners' }),
    ).toBeNull();
    expect(audienceChoice({ communityAudienceAllowed: true, communityName: null })).toBeNull();
  });
});

describe('take-down', () => {
  it('asks a different question when a moderator kept the photo before', () => {
    const guest = { mine: false, canRemove: false };
    expect(takeDownConfirm({ ...guest, takeDown: 'now' })).toMatchObject({
      question: 'recap.takeMeOutConfirm',
      yes: 'recap.takeMeOutYes',
    });
    expect(takeDownConfirm({ ...guest, takeDown: 'review' })).toMatchObject({
      question: 'recap.takeMeOutAskConfirm',
      yes: 'recap.takeMeOutAskYes',
    });
    expect(takeDownConfirm({ ...guest, takeDown: null })).toBeNull();
  });

  it('is not offered to the host team or the uploader, who remove or delete instead', () => {
    // The API would record a host's take-down as a removal by the host, so the
    // "I'm in this photo" confirmation would not be true for them.
    expect(takeDownConfirm({ mine: false, canRemove: true, takeDown: 'now' })).toBeNull();
    expect(takeDownConfirm({ mine: false, canRemove: true, takeDown: 'review' })).toBeNull();
    expect(takeDownConfirm({ mine: true, canRemove: true, takeDown: 'now' })).toBeNull();
  });

  it('says what really happened', () => {
    expect(t(takeDownResultLine('removed'))).toBe(
      "It's down. Anyone who already saved a copy still has it.",
    );
    expect(t(takeDownResultLine('held'))).toBe("It's hidden while we check.");
    expect(t(takeDownResultLine('reported'))).toBe(
      "Thanks. We'll take a look. The photo stays up until then.",
    );
  });
});

describe('resultShown', () => {
  const done = { id: 'r1', at: 2, message: "It's down." };

  it('keeps the result under the photo it was on while that photo is still shown', () => {
    expect(resultShown(done, 'r1')).toBe(false);
    expect(resultShown(null, 'r2')).toBe(false);
  });

  it('shows the result on its own once the photo has left, never under the next one', () => {
    expect(resultShown(done, 'r2')).toBe(true);
    expect(resultShown(done, undefined)).toBe(true);
    // A report that hid the photo: nothing to say, but still not the next photo.
    expect(resultShown({ ...done, message: null }, 'r2')).toBe(true);
  });
});

describe('shownPhoto', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };

  it('draws the photo at the index, or the last one when the list got shorter', () => {
    expect(shownPhoto([a, b], 1, undefined)).toEqual({ recap: b, at: 1, kept: false });
    expect(shownPhoto([a], 1, undefined)).toEqual({ recap: a, at: 0, kept: false });
    // The list still has photos: the one kept for the report sheet isn't needed.
    expect(shownPhoto([b], 0, a)).toEqual({ recap: b, at: 0, kept: false });
  });

  it('keeps the only photo, just reported, while the report sheet is open', () => {
    // Reporting the only photo empties the list; the sheet must stay readable.
    expect(shownPhoto([], 0, a)).toEqual({ recap: a, at: 0, kept: true });
  });

  it('draws nothing once the sheet is closed, or when the viewer is closed', () => {
    expect(shownPhoto([], 0, undefined)).toEqual({ recap: undefined, at: 0, kept: false });
    expect(shownPhoto([a], null, a)).toEqual({ recap: undefined, at: 0, kept: false });
  });
});

describe('emptyLine', () => {
  it('asks for photos only from someone who can add them now', () => {
    expect(emptyLine(true)).toBe('recap.empty');
    expect(t(emptyLine(false))).toBe('No photos yet.');
  });
});

describe('removeConfirm', () => {
  it('lets the uploader delete and the host team remove', () => {
    const up = { removedReason: null };
    expect(removeConfirm({ ...up, mine: true, canRemove: true })?.question).toBe(
      'recap.deleteConfirm',
    );
    expect(removeConfirm({ ...up, mine: false, canRemove: true })?.question).toBe(
      'recap.hostRemoveConfirm',
    );
    expect(removeConfirm({ ...up, mine: false, canRemove: false })).toBeNull();
  });

  it('offers no Delete on a photo you already deleted, though the API keeps canRemove', () => {
    expect(removeConfirm({ mine: true, canRemove: true, removedReason: 'uploader' })).toBeNull();
  });

  it('never promises a deletion is permanent', () => {
    for (const key of ['recap.deleteConfirm', 'recap.hostRemoveConfirm'] as const) {
      expect(t(key)).not.toMatch(/for good|can't be undone|permanent/i);
    }
  });
});

describe('checkPoll', () => {
  const checking = [{ state: 'checking' as const }];

  it('polls while a photo is checking, for two minutes', () => {
    expect(checkPoll(checking, 1_000, 1_000)).toEqual({ poll: true, stillChecking: false });
    expect(checkPoll(checking, 1_000, 1_000 + CHECK_POLL_FOR_MS - 1)).toEqual({
      poll: true,
      stillChecking: false,
    });
  });

  it('then stops and says it is still checking', () => {
    expect(checkPoll(checking, 1_000, 1_000 + CHECK_POLL_FOR_MS)).toEqual({
      poll: false,
      stillChecking: true,
    });
  });

  it('does not poll when nothing is checking', () => {
    expect(checkPoll([{ state: 'visible' }], 1_000, 2_000)).toEqual({
      poll: false,
      stillChecking: false,
    });
  });
});

describe('oldestChecking', () => {
  it('starts the wait at the oldest photo still being checked', () => {
    expect(
      oldestChecking([
        { state: 'checking', createdAt: '2026-12-10T12:01:00Z' },
        { state: 'checking', createdAt: '2026-12-10T12:00:00Z' },
        { state: 'visible', createdAt: '2026-12-10T11:00:00Z' },
      ]),
    ).toBe(Date.parse('2026-12-10T12:00:00Z'));
    expect(oldestChecking([{ state: 'visible', createdAt: '2026-12-10T11:00:00Z' }])).toBeNull();
  });
});

describe('imageFailure', () => {
  it('fetches new links once before showing an error', () => {
    expect(imageFailure('r1', new Map(), 10_000)).toBe('refetch');
    expect(imageFailure('r1', new Map([['r1', 10_000]]), 10_000 + 500)).toBe('failed');
  });

  it('treats a failure long after the last refetch as an expired link again', () => {
    expect(imageFailure('r1', new Map([['r1', 0]]), REFETCH_GRACE_MS + 1)).toBe('refetch');
  });
});

describe('copy', () => {
  it('has no em dashes in the recap copy', () => {
    for (const key of [
      'recap.empty',
      'recap.rules',
      'recap.intro2',
      'recap.stillChecking',
      'recap.permissionDenied',
    ] as const) {
      expect(t(key)).not.toContain(String.fromCharCode(0x2014));
    }
  });
});
