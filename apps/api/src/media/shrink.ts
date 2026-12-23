import sharp from 'sharp';
import { TOO_MANY_PIXELS } from './image-bytes.js';

/** Longest side of the copy that is checked. At this size a JPEG is far below 5 MB. */
export const CHECK_COPY_SIDE = 2048;
/** Rekognition refuses an image under 80 pixels on either side. */
const CHECK_COPY_SIDE_MIN = 80;
/**
 * Interlaced PNGs and progressive JPEGs are decoded whole in memory: at 67
 * megapixels that took 320 to 550 MB (measured 2026-12-22), more than the worker
 * has. Other images are read in strips (about 140 MB at the same size).
 */
const WHOLE_DECODE_PIXELS_MAX = 2 ** 24;

/** Why no copy could be made. The label is stored on the rejected photo. */
export class CannotShrink extends Error {
  constructor(readonly label: typeof TOO_MANY_PIXELS | 'unreadable') {
    super(label);
  }
}

// The worker handles several messages at once; one shrink at a time bounds the memory.
let last: Promise<unknown> = Promise.resolve();

/**
 * A smaller JPEG of a photo, only for the moderation check: it is never stored
 * or shown. Transparent parts become mid grey, so neither white nor black
 * content on a transparent background disappears from the check.
 */
export function shrinkForCheck(bytes: Uint8Array): Promise<Uint8Array> {
  const run = last.then(() => shrink(bytes));
  last = run.catch(() => undefined);
  return run;
}

async function shrink(bytes: Uint8Array): Promise<Uint8Array> {
  // A damaged file is decoded as far as it goes, which is what a browser shows.
  const image = sharp(bytes, { failOn: 'none', sequentialRead: true });
  const meta = await image.metadata().catch(() => {
    throw new CannotShrink('unreadable');
  });
  if (meta.isProgressive && meta.width * meta.height > WHOLE_DECODE_PIXELS_MAX) {
    throw new CannotShrink(TOO_MANY_PIXELS);
  }
  const { data, info } = await image
    .flatten({ background: '#808080' })
    .resize({
      width: CHECK_COPY_SIDE,
      height: CHECK_COPY_SIDE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true })
    .catch(() => {
      throw new CannotShrink('unreadable');
    });
  if (Math.min(info.width, info.height) < CHECK_COPY_SIDE_MIN) {
    throw new CannotShrink('unreadable');
  }
  return data;
}
