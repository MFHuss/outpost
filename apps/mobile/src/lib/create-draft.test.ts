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
    const { form } = await store.load('sam', NOW);
    store.put(form, { ...soccer, title: 'Thu' });
    store.put(form, soccer);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(WRITE_AFTER_MS);
    expect(write).toHaveBeenCalledTimes(1);
    store.put(form, { ...soccer, title: 'Friday soccer' });
    await store.flush();
    expect(readDraft(disk.value, 'sam', NOW)?.title).toBe('Friday soccer');
  });

  it('does not come back after it was cleared, however late a write was', async () => {
    const { disk, store } = setUp();
    const { form } = await store.load('sam', NOW);
    store.put(form, soccer);
    void store.flush();
    store.put(form, { ...soccer, title: 'Later' });
    await store.drop(form);
    await vi.advanceTimersByTimeAsync(WRITE_AFTER_MS * 2);
    expect(disk.value).toBeNull();
  });

  it('is deleted when someone else opens the form, and is not kept while empty', async () => {
    const { disk, store } = setUp(stored(soccer));
    const { form, draft } = await store.load('maya', NOW);
    expect(draft).toBeNull();
    expect(disk.value).toBeNull();
    store.put(form, emptyDraft());
    await store.flush();
    expect(disk.value).toBeNull();
  });

  it('is not touched by a save of an earlier form that ends late', async () => {
    const { disk, store } = setUp();
    const old = await store.load('sam', NOW);
    const now = await store.load('sam', NOW);
    store.put(now.form, soccer);
    store.put(old.form, { ...soccer, title: 'Old' });
    await store.drop(old.form);
    await store.flush();
    expect(readDraft(disk.value, 'sam', NOW)).toEqual(soccer);
  });

  it('says once that it can’t be kept, and when it is kept again', async () => {
    const { write, store } = setUp();
    const { form } = await store.load('sam', NOW);
    const heard = vi.fn(() => store.isKept());
    store.subscribe(heard);
    write.mockRejectedValueOnce(new Error('full')).mockRejectedValueOnce(new Error('full'));
    for (const title of ['One', 'Two', 'Three']) {
      store.put(form, { ...soccer, title });
      await store.flush();
    }
    expect(heard.mock.results.map((r) => r.value)).toEqual([false, true]);
  });
});

describe('when the session ends', () => {
  it('stays if it ran out, and a save that ends after that can still add its id', async () => {
    const { draftStore } = await import('./create-draft');
    const { form } = await draftStore.load('sam', NOW);
    draftStore.put(form, soccer);
    session.ended[0]!({ refused: true });
    const saved = { id: 'e1', slug: 'soccer' };
    draftStore.put(form, { ...soccer, saved });
    await draftStore.flush();
    expect((await draftStore.load('sam', NOW)).draft).toEqual({ ...soccer, saved });
  });

  it('goes if the person ended it, and a save that fails after that never brings it back', async () => {
    const { draftStore } = await import('./create-draft');
    const { form } = await draftStore.load('sam', NOW);
    draftStore.put(form, soccer);
    session.ended[0]!({ refused: false });
    draftStore.put(form, soccer);
    await draftStore.flush();
    expect(secure.value).toBeNull();
    // Nor after the same person signs in again and opens a new form.
    expect((await draftStore.load('sam', NOW)).draft).toBeNull();
    draftStore.put(form, soccer);
    await draftStore.flush();
    expect(secure.value).toBeNull();
  });
});
