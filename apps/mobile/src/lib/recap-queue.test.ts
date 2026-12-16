// The upload queue's file handling, with the native modules replaced by an
// in-memory cache folder: copies of picked photos must not stay on the phone.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CACHE = 'file:///cache/';
const files = new Set<string>();
const session: { cleared?: () => void } = {};
let release: (() => void) | null = null;

vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return 1000;
    }
    delete() {
      files.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(base: { uri: string } | string, name?: string) {
      const root = typeof base === 'string' ? base : base.uri;
      this.uri = name ? `${root}${name}/` : root;
    }
    get exists() {
      return [...files].some((f) => f.startsWith(this.uri));
    }
    list() {
      const out: (File | Directory)[] = [];
      for (const f of files) {
        if (!f.startsWith(this.uri)) continue;
        const rest = f.slice(this.uri.length);
        if (!rest.includes('/')) out.push(new File(f));
      }
      return out;
    }
  }
  return { File, Directory, Paths: { cache: { uri: CACHE } } };
});
vi.mock('expo-image', () => ({
  Image: { clearMemoryCache: async () => {}, clearDiskCache: async () => {} },
}));
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: (uri: string) => ({
      resize: () => {},
      renderAsync: async () => {
        // A test can hold the resizer here, as if the phone were busy.
        if (release === null) await new Promise<void>((r) => (release = r));
        return {
          saveAsync: async () => {
            const out = `${CACHE}ImageManipulator/${uri.split('/').pop()}`;
            files.add(out);
            return { uri: out, width: 1600, height: 1200 };
          },
        };
      },
    }),
  },
}));
vi.mock('./log', () => ({ logWarning: () => {} }));
vi.mock('./secure-store', () => ({ deleteSecure: async () => {} }));
vi.mock('./session', () => ({
  onSessionCleared: (f: () => void) => {
    session.cleared = f;
  },
}));

const picked = (name: string) => `${CACHE}ImagePicker/${name}`;
const asset = (name: string) => ({ uri: picked(name), width: 4000, height: 3000 });
const never = new Promise<never>(() => {});
const calls = {
  ticket: () => never,
  put: () => never,
  complete: () => never,
  attach: () => never,
};

async function load() {
  vi.resetModules();
  return import('./recap-queue');
}

beforeEach(() => {
  files.clear();
  release = () => {};
});

describe('recap-queue files', () => {
  it('sweeps copies left by a closed app at start-up', async () => {
    files.add(picked('left.jpg'));
    files.add(`${CACHE}ImageManipulator/old.jpg`);
    files.add(`${CACHE}loose.jpeg`);
    files.add(`${CACHE}other.db`);
    await load();
    expect([...files]).toEqual([`${CACHE}other.db`]);
  });

  it('deletes picks the app drops at once', async () => {
    const q = await load();
    files.add(picked('extra.jpg'));
    q.discardPicked([picked('extra.jpg')]);
    expect(files.size).toBe(0);
  });

  it('keeps the copy an upload in progress needs, and deletes the original', async () => {
    const q = await load();
    files.add(picked('a.jpg'));
    await q.addPhotos('e1', [asset('a.jpg')], 'guests', calls, () => {});
    expect([...files]).toEqual([`${CACHE}ImageManipulator/a.jpg`]);
  });

  it('deletes every picked photo when the person signs out while they are prepared', async () => {
    const q = await load();
    ['a.jpg', 'b.jpg', 'c.jpg'].forEach((n) => files.add(picked(n)));
    release = null;
    const adding = q.addPhotos(
      'e1',
      [asset('a.jpg'), asset('b.jpg'), asset('c.jpg')],
      'guests',
      calls,
      () => {},
    );
    await vi.waitFor(() => expect(release).not.toBeNull());
    session.cleared!();
    release!();
    await adding;
    expect([...files]).toEqual([]);
  });
});
