import { describe, expect, it } from 'vitest';
import { t } from '@outpost/i18n';
import {
  actionsFor,
  addBlocked,
  altText,
  audienceLine,
  mergeFresh,
  showable,
  stateLine,
  takeDownDone,
  type Recap,
} from './recap-state';

export function recap(over: Partial<Recap> = {}): Recap {
  return {
    id: 'r1',
    state: 'visible',
    url: 'http://localhost:9000/outpost-media/recaps/r1.jpg?X-Amz-Signature=x',
    width: 1600,
    height: 1200,
    uploader: null,
    mine: false,
    canRemove: false,
    takeDown: 'now',
    canReport: true,
    audience: null,
    communityFrom: null,
    removedReason: null,
    createdAt: '2026-12-13T04:00:00.000Z',
    ...over,
  };
}

describe('recap state lines', () => {
  it('says nothing about a photo that is up', () => {
    expect(stateLine(recap())).toBeNull();
    expect(showable(recap())).toBe(true);
    expect(showable(recap({ url: null }))).toBe(false);
  });

  it('gives the uploader each state and removal reason', () => {
    expect(stateLine(recap({ state: 'checking' }))).toBe('recap.checking');
    expect(stateLine(recap({ state: 'rejected' }))).toBe('recap.rejected');
    expect(stateLine(recap({ state: 'held' }))).toBe('recap.held');
    expect(stateLine(recap({ state: 'removed', removedReason: 'host' }))).toBe('recap.removedHost');
    expect(stateLine(recap({ state: 'removed', removedReason: 'person_in_photo' }))).toBe(
      'recap.removedPerson',
    );
    expect(stateLine(recap({ state: 'removed', removedReason: 'moderator' }))).toBe(
      'recap.removedOutpost',
    );
    expect(stateLine(recap({ state: 'removed', removedReason: 'uploader' }))).toBe(
      'recap.removedUploader',
    );
  });

  it('never names the person who asked for a take-down', () => {
    for (const key of [
      'recap.removedPerson',
      'recap.takeMeOutConfirm',
      'inbox.recapRemovedPerson',
    ] as const) {
      expect(t(key, { title: 'Ramsay crag day' })).not.toMatch(/@|\{\{name\}\}/);
    }
  });
});

describe('what a viewer can do', () => {
  it('lets the uploader delete their own photo and nothing else', () => {
    expect(actionsFor(recap({ mine: true, canRemove: true, takeDown: null }))).toEqual(['delete']);
  });

  it('offers no Delete on a photo its uploader already deleted, whatever canRemove says', () => {
    const deleted = recap({
      mine: true,
      canRemove: true,
      state: 'removed',
      removedReason: 'uploader',
    });
    expect(actionsFor(deleted)).toEqual([]);
    expect(stateLine(deleted)).toBe('recap.removedUploader');
    // Someone else's take-down leaves her the Delete.
    expect(
      actionsFor(recap({ mine: true, canRemove: true, state: 'removed', removedReason: 'host' })),
    ).toEqual(['delete']);
  });

  it('offers a host Remove, not a second take-down', () => {
    expect(actionsFor(recap({ canRemove: true, takeDown: 'now' }))).toEqual(['hostRemove']);
  });

  it('asks a guest the right question for each take-down', () => {
    expect(actionsFor(recap({ takeDown: 'now' }))).toEqual(['takeDown']);
    expect(actionsFor(recap({ takeDown: 'review' }))).toEqual(['askReview']);
    expect(actionsFor(recap({ takeDown: null }))).toEqual([]);
  });

  it('says what the take-down did, as the API answered', () => {
    expect(takeDownDone('removed')).toBe('recap.takeMeOutDone');
    expect(takeDownDone('held')).toBe('recap.takeMeOutReview');
    expect(takeDownDone('reported')).toBe('recap.takeMeOutReported');
  });
});

describe('names and alt text', () => {
  it('names the uploader only when the API does', () => {
    expect(altText(t, 'Ramsay crag day', recap())).toBe('Photo from Ramsay crag day');
    expect(
      altText(
        t,
        'Ramsay crag day',
        recap({ uploader: { displayName: 'Priya', username: 'priya' } as Recap['uploader'] }),
      ),
    ).toBe('Photo from Ramsay crag day by Priya');
  });

  it('tells the uploader who sees their photo', () => {
    expect(audienceLine(recap())).toBeNull();
    expect(audienceLine(recap({ mine: true, audience: 'guests' }))).toBe('guests');
    // A photo that is down, hidden or turned down is seen by nobody.
    for (const state of ['removed', 'held', 'rejected'] as const) {
      expect(audienceLine(recap({ mine: true, audience: 'guests', state }))).toBeNull();
    }
    expect(
      audienceLine(
        recap({
          mine: true,
          audience: 'community',
          communityFrom: { slug: 'yyc', name: 'YYC Climbers' },
        }),
      ),
    ).toBe('community');
    // Sharing stopped being allowed: the photo fell back to guests only.
    expect(audienceLine(recap({ mine: true, audience: 'community', communityFrom: null }))).toBe(
      'guests',
    );
  });
});

describe('adding', () => {
  const now = Date.parse('2026-12-14T00:00:00Z');
  const g = { open: true, canAdd: false, addClosesAt: '2026-12-27T04:00:00Z', remaining: 4 };
  it('says why adding is closed', () => {
    expect(addBlocked({ ...g, canAdd: true }, now)).toBeNull();
    expect(addBlocked({ ...g, open: false }, now)).toBe('recap.off');
    expect(addBlocked({ ...g, addClosesAt: '2026-12-13T00:00:00Z' }, now)).toBe('recap.closed');
    expect(addBlocked({ ...g, remaining: 0 }, now)).toBe('recap.full');
    expect(addBlocked(g, now)).toBe('recap.eventFull');
  });
});

describe('fresh links', () => {
  it('replaces the first page and keeps older pages', () => {
    const old = recap({ id: 'old', createdAt: '2026-12-01T00:00:00Z' });
    const gone = recap({ id: 'gone', createdAt: '2026-12-12T00:00:00Z' });
    const fresh = recap({ id: 'r1', url: 'new', createdAt: '2026-12-10T00:00:00Z' });
    expect(mergeFresh([gone, recap(), old], [fresh], true).map((r) => r.id)).toEqual(['r1', 'old']);
    expect(mergeFresh([gone, recap(), old], [fresh], false)).toEqual([fresh]);
  });
});
