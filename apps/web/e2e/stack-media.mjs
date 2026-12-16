// Recap photos (ADR 0050) in the browser suite: an in-memory stand-in for the media
// bucket, so the suite needs no S3. It behaves like the real one where the screens can
// tell: the browser PUTs the upload to a signed link, the worker reads those bytes, and
// a checked recap photo is readable only through a signed link that runs out
// (READ_LINK_SECONDS in storage.ts). Public photos are not served: no spec needs them.
// The control server serves the links (127.0.0.1 only); the web app's CSP allows it
// through UPLOAD_ORIGIN (playwright.config.ts).
import { randomBytes } from 'node:crypto';

const LINK_MS = 15 * 60_000;

export function fakeMediaStorage({ origin }) {
  /** mediaId -> { bytes, mime } as the browser uploaded it */
  const uploads = new Map();
  /** mediaId -> { bytes, mime } checked recap photos */
  const recaps = new Map();
  /** token -> { kind: 'put' | 'get', id, mime, size?, until } */
  const links = new Map();

  const link = (kind, id, mime, size) => {
    const token = randomBytes(24).toString('hex');
    links.set(token, { kind, id, mime, size, until: Date.now() + LINK_MS });
    return token;
  };

  const storage = {
    async presignUpload(id, mime, byteSize) {
      return `${origin}/media-upload/${id}?token=${link('put', id, mime, byteSize)}`;
    },
    async uploadedSize(id) {
      return uploads.get(id)?.bytes.length ?? null;
    },
    async readUpload(id) {
      const u = uploads.get(id);
      return u ? { bytes: new Uint8Array(u.bytes) } : null;
    },
    async discardUpload(id) {
      uploads.delete(id);
    },
    async putPublic() {},
    async deletePublic() {},
    async putPrivate(id, mime, bytes) {
      recaps.set(id, { bytes: Buffer.from(bytes), mime });
    },
    async deletePrivate(id) {
      recaps.delete(id);
    },
    async presignRead(id, mime) {
      return `${origin}/media-recap/${id}.jpg?token=${link('get', id, mime)}`;
    },
  };

  const cors = (req, res) => {
    res.setHeader('access-control-allow-origin', req.headers.origin ?? '*');
    res.setHeader('access-control-allow-methods', 'PUT');
    res.setHeader('access-control-allow-headers', 'content-type');
  };

  /** Serves the upload and read links; returns false for any other request. */
  async function serve(req, res) {
    const url = new URL(req.url, 'http://x');
    const upload = url.pathname.startsWith('/media-upload/');
    const read = url.pathname.startsWith('/media-recap/');
    if (!upload && !read) return false;
    if (upload && req.method === 'OPTIONS') {
      cors(req, res);
      res.statusCode = 204;
      res.end();
      return true;
    }
    const l = links.get(url.searchParams.get('token') ?? '');
    const id = url.pathname.split('/')[2]?.replace(/\.jpg$/, '');
    const ok = l && l.id === id && l.until > Date.now();
    if (upload && req.method === 'PUT') {
      cors(req, res);
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bytes = Buffer.concat(chunks);
      // Like S3: the signed type and length must match.
      if (
        !ok ||
        l.kind !== 'put' ||
        bytes.length !== l.size ||
        req.headers['content-type'] !== l.mime
      ) {
        res.statusCode = 403;
        res.end();
        return true;
      }
      uploads.set(id, { bytes, mime: l.mime });
      res.end();
      return true;
    }
    const photo = read && req.method === 'GET' && ok && l.kind === 'get' && recaps.get(id);
    if (!photo) {
      res.statusCode = 403;
      res.end();
      return true;
    }
    res.setHeader('content-type', photo.mime);
    res.setHeader('cache-control', 'private, max-age=900');
    res.end(photo.bytes);
    return true;
  }

  return { storage, serve };
}

/**
 * Control actions for the recap tests, merged into stack.mjs's `actions`. `photo-check`
 * holds the photo check for one person's uploads, so a test can see a photo while it is
 * being checked, then lets it run. Per person, so tests running at the same time are
 * not held.
 * @param {{ prisma: any, moderations: any[] }} deps every MediaModeration instance
 */
export function mediaActions({ prisma, moderations }) {
  /** email -> media ids whose check is waiting */
  const held = new Map();
  for (const m of moderations) {
    const moderate = m.moderate.bind(m);
    m.moderate = async (mediaId) => {
      const media = await prisma.media.findUnique({
        where: { id: mediaId },
        select: { owner: { select: { email: true } } },
      });
      const waiting = media && held.get(media.owner.email);
      if (waiting) {
        waiting.add(mediaId);
        return;
      }
      return moderate(mediaId);
    };
    m.moderateNow = moderate;
  }
  return {
    /** { email, hold } Holds the photo check for this person's uploads, or runs the waiting ones. */
    async 'photo-check'({ email, hold }) {
      if (hold) {
        held.set(email, held.get(email) ?? new Set());
        return { waiting: 0 };
      }
      const waiting = [...(held.get(email) ?? [])];
      held.delete(email);
      for (const id of waiting) await moderations[0].moderateNow(id);
      return { waiting: waiting.length };
    },
  };
}
