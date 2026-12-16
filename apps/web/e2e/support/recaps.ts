// Set-up for the recap photo tests (ADR 0050): an event that is over with guests who
// were there, photos added through the API, and the stack's hold on the photo check
// (e2e/stack-media.mjs). The browser is only used for the screens under test.
import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { api, control, drain, event, join, moveEvent, runJobs, type Person } from './api';

/** A real PNG, a colour gradient, so the photo check and the browser can decode it. */
export function png(width = 800, height = 600): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      raw[row + 1 + x * 3] = Math.round((x / width) * 200) + 40;
      raw[row + 2 + x * 3] = Math.round((y / height) * 120) + 80;
      raw[row + 3 + x * 3] = 150;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A title no other test uses, so staff can find this event's report in the shared queue. */
export const uniqueTitle = (base = 'Thursday pickleball at Shouldice') =>
  `${base} ${randomUUID().slice(0, 4)}`;

/** A free event that ended three hours ago; every guest in `guests` was there. */
export async function pastEvent(host: Person, guests: Person[], title = uniqueTitle()) {
  const ev = await event(host, { title, maxSpots: 12 });
  for (const g of guests) await join(g, ev.id);
  await moveEvent(ev.id, -3);
  await runJobs('event_complete', ev.id);
  return { ...ev, title };
}

export interface RecapItem {
  id: string;
  state: string;
  url: string | null;
  mine: boolean;
  removedReason: string | null;
}

export const gallery = (p: Person, eventId: string) =>
  api<{ open: boolean; items: RecapItem[] }>(`/v1/events/${eventId}/recaps`, { token: p.token });

/** A photo added the way the app adds one: ticket, upload, complete, attach. Checked unless held. */
export async function addPhoto(p: Person, eventId: string, size: [number, number] = [800, 600]) {
  const bytes = png(...size);
  const { mediaId, uploadUrl } = await api<{ mediaId: string; uploadUrl: string }>('/v1/media', {
    token: p.token,
    method: 'POST',
    body: { purpose: 'recap', contentType: 'image/png', byteSize: bytes.length },
  });
  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': 'image/png' },
    body: new Uint8Array(bytes),
  });
  if (!put.ok) throw new Error(`upload -> ${put.status}`);
  await api(`/v1/media/${mediaId}/complete`, { token: p.token, method: 'POST' });
  const recap = await api<RecapItem>(`/v1/events/${eventId}/recaps`, {
    token: p.token,
    method: 'POST',
    body: { mediaId },
  });
  await drain();
  // The check runs on the worker: wait for its verdict, so the test starts from a shown photo.
  for (let i = 0; i < 40; i++) {
    const now = (await gallery(p, eventId)).items.find((r) => r.id === recap.id);
    if (now && now.state !== 'checking') return now;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`photo ${recap.id} still being checked`);
}

/** Holds the photo check for this person's uploads (`hold`), or runs the waiting ones. */
export const photoCheck = (p: Person, hold: boolean) =>
  control<{ waiting: number }>('photo-check', { email: p.email, hold });

export const takeMeOut = (p: Person, recapId: string) =>
  api<{ result: string }>(`/v1/recaps/${recapId}/take-me-out`, { token: p.token, method: 'POST' });

/** Where a photo link points in the test stack: nothing with it may reach a page that can't show it. */
export const PHOTO_LINK = '/media-recap/';
