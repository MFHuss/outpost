import { beforeEach, expect, it, vi } from 'vitest';

// The links are to private groups, so none may be left for the next person on the phone.
const store = new Map<string, string>();
let endSession = () => {};
vi.mock('./secure-store', () => ({
  readSecure: async (k: string) => store.get(k) ?? null,
  writeSecure: async (k: string, v: string) => void store.set(k, v),
  deleteSecure: async (k: string) => void store.delete(k),
}));
vi.mock('./session', () => ({
  onSessionCleared: (listener: () => void) => {
    endSession = listener;
  },
}));

const { rememberChatLink, seenChatLinks } = await import('./chat-links-seen');

beforeEach(() => store.clear());

it('remembers a link once', async () => {
  await rememberChatLink(await seenChatLinks(), 'https://t.me/a');
  await rememberChatLink(await seenChatLinks(), 'https://t.me/b');
  await rememberChatLink(await seenChatLinks(), 'https://t.me/a');
  expect(await seenChatLinks()).toEqual(['https://t.me/b', 'https://t.me/a']);
});

it('forgets them all when the session ends, however it ends', async () => {
  await rememberChatLink([], 'https://t.me/a');
  endSession();
  await vi.waitFor(() => expect(store.size).toBe(0));
  expect(await seenChatLinks()).toEqual([]);
});
