import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDraftStore, readDraft, WRITE_AFTER_MS } from './create-draft';
import { emptyDraft, type CreateDraft } from './create-event';

const session = vi.hoisted(() => ({ ended: [] as ((end: { refused: boolean }) => void)[] }));
const secure = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('./session', () => ({
  onSessionCleared: (f: (end: { refused: boolean }) => void) => session.ended.push(f),
}));
vi.mock('./secure-store', () => ({
  readSecure: async () => secure.value,
  writeSecure: async (_key: string, value: string) => void (secure.value = value),
  deleteSecure: async () => void (secure.value = null),
}));

const NOW = new Date('2026-12-23T12:00:00-06:00');
const soccer: CreateDraft = {
  ...emptyDraft(),
  title: 'Thursday pickup soccer',
  date: '2026-12-24',
  privateMode: true,
  privateAddress: '12 Example Lane NE',
};
const stored = (draft: object, owner = 'sam') => JSON.stringify({ owner, draft });

describe('readDraft', () => {
  it('gives a person their own draft back, and nobody else’s', () => {
    expect(readDraft(stored(soccer), 'sam', NOW)).toEqual(soccer);
    expect(readDraft(stored(soccer), 'maya', NOW)).toBeNull();
    expect(readDraft('not json', 'sam', NOW)).toBeNull();
  });

  it('drops a day that has passed in Calgary, and keeps the rest', () => {
    const next = new Date('2026-12-25T00:30:00-06:00');
    expect(readDraft(stored(soccer), 'sam', next)).toEqual({ ...soccer, date: '' });
  });

  it('keeps what it can of a draft another version of the app wrote', () => {
    const old = { title: 'Board games', visibility: 'friends', minSpots: 4 };
    expect(readDraft(stored(old), 'sam', NOW)).toEqual({ ...emptyDraft(), title: 'Board games' });
  });
});

describe('the kept draft', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setUp(first: string | null = null) {
    const disk = { value: first };
    const write = vi.fn(async (v: string) => void (disk.value = v));
    const store = createDraftStore({
      read: async () => disk.value,
      write,
      remove: async () => void (disk.value = null),
    });
    return { disk, write, store };
  }

  it('is written once the typing pauses, or at once when the app is left', async () => {
    const { disk, write, store } = setUp();
    store.put('sam', { ...soccer, title: 'Thu' });
    store.put('sam', soccer);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(WRITE_AFTER_MS);
    expect(write).toHaveBeenCalledTimes(1);
    store.put('sam', { ...soccer, title: 'Friday soccer' });
    await store.flush();
    expect(readDraft(disk.value, 'sam', NOW)?.title).toBe('Friday soccer');
  });

  it('does not come back after it was cleared, however late a write was', async () => {
    const { disk, store } = setUp();
    store.put('sam', soccer);
    void store.flush();
    store.put('sam', { ...soccer, title: 'Later' });
    await store.drop();
    await vi.advanceTimersByTimeAsync(WRITE_AFTER_MS * 2);
    expect(disk.value).toBeNull();
  });

  it('is deleted when someone else opens the form, and is not kept while empty', async () => {
    const { disk, store } = setUp(stored(soccer));
    expect(await store.load('maya', NOW)).toBeNull();
    expect(disk.value).toBeNull();
    store.put('maya', emptyDraft());
    await store.flush();
    expect(disk.value).toBeNull();
  });
});

describe('when the session ends', () => {
  it('stays if it ran out, and goes if the person signed out', async () => {
    const { draftStore } = await import('./create-draft');
    const [ended] = session.ended;
    draftStore.put('sam', soccer);
    ended!({ refused: true });
    expect(await draftStore.load('sam', NOW)).toEqual(soccer);
    ended!({ refused: false });
    expect(await draftStore.load('sam', NOW)).toBeNull();
  });
});
