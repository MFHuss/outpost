// Data export (ADR 0051) in the browser suite: an in-memory stand-in for the private
// exports bucket, so the suite needs no S3. It behaves like the real one where the screen
// can tell: a link works for 60 seconds, and the file comes as an attachment with
// `Cache-Control: private, no-store`, the headers export-storage.ts stores on the object.
// The control server serves the links (127.0.0.1 only).
import { randomBytes } from 'node:crypto';

const LINK_MS = 60_000;

export function fakeExportStorage({ origin }) {
  /** exportId -> { files: { json, html }, day } */
  const stored = new Map();
  /** token -> { exportId, format, until } */
  const links = new Map();

  const storage = {
    async put(exportId, files, day) {
      stored.set(exportId, { files, day });
    },
    async presign(exportId, format) {
      const token = randomBytes(24).toString('hex');
      links.set(token, { exportId, format, until: Date.now() + LINK_MS });
      return `${origin}/export-file/${exportId}/data.${format}?token=${token}`;
    },
    async delete(exportId) {
      stored.delete(exportId);
    },
  };

  /** Serves GET /export-file/...; returns false for any other request. */
  function serve(req, res) {
    const url = new URL(req.url, 'http://x');
    if (req.method !== 'GET' || !url.pathname.startsWith('/export-file/')) return false;
    const link = links.get(url.searchParams.get('token') ?? '');
    const copy = link && stored.get(link.exportId);
    if (!link || link.until < Date.now() || !copy) {
      res.statusCode = 403;
      res.end();
      return true;
    }
    res.setHeader(
      'content-type',
      link.format === 'json' ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8',
    );
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader(
      'content-disposition',
      `attachment; filename="outpost-data-${copy.day}.${link.format}"`,
    );
    res.end(copy.files[link.format]);
    return true;
  }

  return { storage, serve };
}
