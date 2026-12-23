import sharp from 'sharp';
import {
  dimensionsOf,
  isPlain,
  sniffImageType,
  stripMetadata,
  TOO_MANY_PIXELS,
  tooManyPixels,
} from './image-bytes.js';
import { MAX_UPLOAD_BYTES } from './storage.js';

/**
 * What Rekognition takes, for image bytes sent with the call
 * (https://docs.aws.amazon.com/rekognition/latest/dg/limits.html, read 2026-12-22).
 */
const REKOGNITION_BYTES_MAX = 5 * 1024 * 1024;
const REKOGNITION_SIDE_MAX = 10_000;
const REKOGNITION_SIDE_MIN = 80;

/** The longest side of a copy made for the check. */
export const CHECK_COPY_SIDE = 2048;

/**
 * The longest side of a photo the worker draws again for publishing: more than the
 * 1,600 pixels the web and mobile apps upload. Its size may not pass the upload
 * limit either (MAX_UPLOAD_BYTES). Without these a crafted 1.9 MB PNG came out at
 * 229 MB, and took 610 MB of memory to write.
 */
export const REDRAWN_SIDE = 2560;

/**
 * An interlaced PNG or a progressive JPEG is decoded whole in memory, where any
 * other is read a few rows at a time. The worker has 512 MB and also runs the
 * payment jobs, so a bigger one is refused (figures in ADR 0063). A PNG can take
 * 8 bytes a pixel, so its limit is the lower one.
 */
const WHOLE_DECODE_PIXELS_MAX = { 'image/jpeg': 2 ** 24, 'image/png': 2 ** 23 };

// Keeps the memory down: one thread (each one holds its own rows of a wide
// image, which more than doubled the peak), and nothing kept once a check is over.
sharp.concurrency(1);
sharp.cache(false);

/** The photo can't be checked, so it can't be published. Final: a retry changes nothing. */
export class CannotCheck extends Error {
  constructor(readonly label: typeof TOO_MANY_PIXELS | 'unreadable') {
    super(label);
  }
}

let last: Promise<unknown> = Promise.resolve();

/**
 * One photo at a time: the worker takes up to ten jobs at once, and each could
 * need a large part of its memory.
 */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = last.then(work);
  last = run.catch(() => undefined);
  return run;
}

/**
 * The file to check and to publish, given an upload without its metadata
 * (ADR 0063). A plain one (isPlain) comes back byte for byte. Any other needs a
 * step to turn its data into colours (a colour profile, CMYK, transparency), and
 * a browser, a phone and Rekognition may each do that differently. So it is done
 * once, here: the result is a plain sRGB file of limited size, and nobody sees
 * another version. Throws CannotCheck when that can't be done.
 */
export function plainCopy(bytes: Uint8Array): Promise<Uint8Array> {
  return inTurn(async () => {
    const type = sniffImageType(bytes);
    if (!type) throw new CannotCheck('unreadable');
    if (isPlain(bytes, type)) return bytes;
    await openSafely(bytes);
    let out: Uint8Array;
    try {
      const image = sharp(bytes, { failOn: 'none', sequentialRead: true })
        .toColourspace('srgb')
        .resize({
          width: REDRAWN_SIDE,
          height: REDRAWN_SIDE,
          fit: 'inside',
          withoutEnlargement: true,
        });
      // Adaptive filters keep a photo in a PNG near the size it came in.
      const encoded =
        type === 'image/png' ? image.png({ adaptiveFiltering: true }) : image.jpeg({ quality: 92 });
      out = stripMetadata(await encoded.toBuffer(), type);
    } catch {
      throw new CannotCheck('unreadable');
    }
    if (out.length > MAX_UPLOAD_BYTES) throw new CannotCheck(TOO_MANY_PIXELS);
    return out;
  });
}

/**
 * The images to have checked for a file from plainCopy (ADR 0063). Every one
 * must pass. Throws CannotCheck when there is nothing safe to send.
 *
 * Usually one: the exact bytes that will be published, or a smaller copy when
 * they are over Rekognition's limit. A PNG with transparent parts gives two,
 * laid on white and on black, since what people see depends on what is behind
 * it: a picture drawn only in the transparency is plain on one background.
 */
export function imagesToCheck(bytes: Uint8Array): Promise<Uint8Array[]> {
  return inTurn(async () => {
    const { type, long, short } = headerOf(bytes);
    if (short < REKOGNITION_SIDE_MIN) throw new CannotCheck('unreadable');
    if (bytes.length <= REKOGNITION_BYTES_MAX && isPlain(bytes, type)) return [bytes];

    const { hasAlpha } = await openSafely(bytes);
    if (Math.round(short * Math.min(1, CHECK_COPY_SIDE / long)) < REKOGNITION_SIDE_MIN) {
      throw new CannotCheck('unreadable');
    }
    const onWhite = await copyOn('#ffffff', bytes);
    if (!hasAlpha) return [onWhite];
    const onBlack = await copyOn('#000000', bytes);
    // The same on both: nothing shows through (most screenshots have an alpha
    // channel that is opaque everywhere), so one check is enough.
    return onWhite.equals(onBlack) ? [onWhite] : [onWhite, onBlack];
  });
}

/**
 * The type and size, from the file's header, before any image library sees it:
 * a small file can claim a frame that takes gigabytes to decode.
 */
function headerOf(bytes: Uint8Array) {
  const type = sniffImageType(bytes);
  const size = type && dimensionsOf(bytes, type);
  if (!size) throw new CannotCheck('unreadable');
  const long = Math.max(size.width, size.height);
  const short = Math.min(size.width, size.height);
  if (long > REKOGNITION_SIDE_MAX || tooManyPixels(size)) throw new CannotCheck(TOO_MANY_PIXELS);
  return { type, size, long, short };
}

/** Throws unless the photo can be decoded within the worker's memory. Reads headers only. */
async function openSafely(bytes: Uint8Array) {
  const { type, size } = headerOf(bytes);
  // A damaged file is read as far as it goes, here and when decoding, as a
  // browser does.
  const meta = await sharp(bytes, { failOn: 'none' })
    .metadata()
    .catch(() => {
      throw new CannotCheck('unreadable');
    });
  // The limits hold only if the decoder sees the same frame.
  if (meta.width !== size.width || meta.height !== size.height) {
    throw new CannotCheck('unreadable');
  }
  if (meta.isProgressive && size.width * size.height > WHOLE_DECODE_PIXELS_MAX[type]) {
    throw new CannotCheck(TOO_MANY_PIXELS);
  }
  return meta;
}

async function copyOn(background: string, bytes: Uint8Array): Promise<Buffer> {
  try {
    return await sharp(bytes, { failOn: 'none', sequentialRead: true })
      .flatten({ background })
      .resize({
        width: CHECK_COPY_SIDE,
        height: CHECK_COPY_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    throw new CannotCheck('unreadable');
  }
}
