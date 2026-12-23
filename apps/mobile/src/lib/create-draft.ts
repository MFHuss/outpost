// The plan someone is making, kept on the phone so it is never lost: not to the app being closed
// in the background, a lost connection, or a session that ran out. It can hold a home address, so
// it lives in the keystore (out of backups) under its owner's id. It goes when the plan is saved
// or cleared, on sign-out and account deletion, and as soon as anyone else opens the form.
import { z } from 'zod';
import { repeatSchema, refundPolicySchema, todayIn } from '@outpost/validation';
import { emptyDraft, isUntouched, VISIBILITIES, type CreateDraft } from './create-event';
import { CITY_TIME_ZONE } from './format';
import { logWarning } from './log';
import { deleteSecure, readSecure, writeSecure } from './secure-store';
import { onSessionCleared } from './session';

const KEY = 'outpost.createDraft';
/** Typing pauses this long before it is written. Leaving the app writes at once. */
export const WRITE_AFTER_MS = 600;

const start = emptyDraft();
const place = z
  .object({
    id: z.string(),
    name: z.string(),
    address: z.string(),
    lat: z.number(),
    lng: z.number(),
  })
  .nullable()
  .catch(null);

// A part an older or newer version of the app wrote differently falls back on its own, so an
// update never throws the rest away.
const draftSchema = z.object({
  title: z.string().catch(start.title),
  description: z.string().catch(start.description),
  hostNote: z.string().catch(start.hostNote),
  arrivalNote: z.string().catch(start.arrivalNote),
  dayPlan: z.string().catch(start.dayPlan),
  tagIds: z.array(z.string()).catch([]),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .catch(start.date),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .catch(start.time),
  durationMinutes: z.number().catch(start.durationMinutes),
  repeat: repeatSchema.catch(start.repeat),
  venue: place,
  privateMode: z.boolean().catch(start.privateMode),
  privateAddress: z.string().catch(start.privateAddress),
  area: place,
  minSpots: z.string().catch(start.minSpots),
  maxSpots: z.string().catch(start.maxSpots),
  visibility: z.enum(VISIBILITIES).catch(start.visibility),
  locationReveal: z.enum(['public', 'after_approval']).catch(start.locationReveal),
  guestsCanInvite: z.boolean().catch(start.guestsCanInvite),
  inviteTouched: z.boolean().catch(start.inviteTouched),
  communityId: z.string().nullable().catch(null),
  price: z.string().catch(start.price),
  refundPolicy: refundPolicySchema.catch(start.refundPolicy),
  goNoGoHoursBefore: z.string().catch(start.goNoGoHoursBefore),
  saved: z.object({ id: z.string(), slug: z.string() }).nullable().catch(null),
}) satisfies z.ZodType<CreateDraft>;
const storedSchema = z.object({ owner: z.string(), draft: draftSchema });

/** The stored draft if it is this person's, without a day that has passed. */
export function readDraft(raw: string | null, owner: string, now: Date): CreateDraft | null {
  if (!raw) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const stored = storedSchema.safeParse(json);
  if (!stored.success || stored.data.owner !== owner) return null;
  const { draft } = stored.data;
  return draft.date && draft.date < todayIn(CITY_TIME_ZONE, now) ? { ...draft, date: '' } : draft;
}

export interface DraftKeep {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  remove(): Promise<void>;
}

/**
 * Writes one at a time and in order, so a late write never brings back a draft that was cleared.
 * Only the form that was opened last may write: `load` gives it a number, which stops counting
 * when another form opens or the person signs out. A save that ends after that changes nothing.
 */
export function createDraftStore(keep: DraftKeep) {
  let forms = 0;
  let open: { form: number; owner: string } | null = null;
  let waiting: { owner: string; draft: CreateDraft } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let kept = true;
  const listeners = new Set<() => void>();

  function next<T>(run: () => Promise<T>): Promise<T | undefined> {
    const done = queue.then(run).catch((e: unknown) => {
      logWarning('Could not reach the stored draft', e);
      return undefined;
    });
    queue = done;
    return done;
  }

  function setKept(now: boolean) {
    if (now === kept) return;
    kept = now;
    listeners.forEach((l) => l());
  }

  async function write(value: string) {
    try {
      await keep.write(value);
      setKept(true);
    } catch (e) {
      setKept(false);
      throw e;
    }
  }

  /** Writes what is waiting now. Resolves once it is stored. */
  function flush(): Promise<unknown> {
    clearTimeout(timer);
    const now = waiting;
    waiting = null;
    if (!now) return queue;
    return next(() => (isUntouched(now.draft) ? keep.remove() : write(JSON.stringify(now))));
  }

  function clear(): Promise<unknown> {
    clearTimeout(timer);
    waiting = null;
    setKept(true);
    return next(() => keep.remove());
  }

  return {
    flush,
    /** Remembers the draft, and writes it once the typing pauses. */
    put(form: number, draft: CreateDraft) {
      if (open?.form !== form) return;
      waiting = { owner: open.owner, draft };
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), WRITE_AFTER_MS);
    },
    /** Opens the form for this person, with their draft if there is one. Anyone else's is deleted. */
    async load(owner: string, now: Date): Promise<{ form: number; draft: CreateDraft | null }> {
      const form = ++forms;
      void flush();
      open = { form, owner };
      const raw = await next(() => keep.read());
      const draft = readDraft(raw ?? null, owner, now);
      if (raw && !draft) await next(() => keep.remove());
      return { form, draft };
    },
    /** The plan is saved or cleared. The form stays open for the next one. */
    async drop(form: number): Promise<void> {
      if (open?.form === form) await clear();
    },
    /** The person signed out: the draft goes, and no form open until now can write it again. */
    close(): Promise<unknown> {
      open = null;
      return clear();
    },
    /** False from a write that failed until one that works: closing the app loses the draft. */
    isKept: () => kept,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const draftStore = createDraftStore({
  read: () => readSecure(KEY),
  write: (value) => writeSecure(KEY, value),
  remove: () => deleteSecure(KEY),
});

// A session that ran out is not the person's choice: they sign in again and carry on.
onSessionCleared(({ refused }) => void (refused ? draftStore.flush() : draftStore.close()));
