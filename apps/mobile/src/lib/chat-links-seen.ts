// The chat links whose notice this person has read (ADR 0047). They are links to private
// groups, so they go when the session ends, however it ends: the next person on this phone
// must not inherit them, and sees the notice for themselves.
import { deleteSecure, readSecure, writeSecure } from './secure-store';
import { onSessionCleared } from './session';

const SEEN_KEY = 'chatLinkNoticeSeen';
const KEEP = 50;

export async function seenChatLinks(): Promise<string[]> {
  const raw = await readSecure(SEEN_KEY).catch(() => null);
  try {
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

/** Remembers a link, newest last, on top of what `seenChatLinks` returned. */
export async function rememberChatLink(seen: string[], url: string): Promise<void> {
  const next = [...seen.filter((l) => l !== url), url].slice(-KEEP);
  await writeSecure(SEEN_KEY, JSON.stringify(next)).catch(() => {});
}

onSessionCleared(() => {
  void deleteSecure(SEEN_KEY).catch(() => {});
});
