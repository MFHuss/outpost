import sharp from 'sharp';
import { dimensionsOf, sniffImageType, TOO_MANY_PIXELS, tooManyPixels } from './image-bytes.js';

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
 * An interlaced PNG or a progressive JPEG is decoded whole in memory, where any
 * other is read a few rows at a time. The worker has 512 MB and also runs the
 * payment jobs, so a bigger one is refused (figures in ADR 0063).
 */
const WHOLE_DECODE_PIXELS_MAX = 2 ** 24;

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
 * The images to have checked in place of an upload (ADR 0063). Every one must
 * pass. Throws CannotCheck when there is nothing safe to send.
 *
 * Usually one: the exact bytes that will be published, or a smaller copy when
 * they are over Rekognition's limit. A PNG with transparent parts gives two,
 * laid on white and on black, since what people see depends on what is behind
 * it: a picture drawn only in the transparency is plain on one background.
 *
 * One upload at a time: the worker takes up to ten jobs at once, and each could
 * need a large part of its memory.
 */
export function imagesToCheck(bytes: Uint8Array): Promise<Uint8Array[]> {
  const run = last.then(() => prepare(bytes));
  last = run.catch(() => undefined);
  return run;
}

async function prepare(bytes: Uint8Array): Promise<Uint8Array[]> {
  // From the file's header, before any image library sees it: a small file can
  // claim a frame that takes gigabytes to decode.
  const type = sniffImageType(bytes);
  const size = type && dimensionsOf(bytes, type);
  if (!size) throw new CannotCheck('unreadable');
  const long = Math.max(size.width, size.height);
  const short = Math.min(size.width, size.height);
  if (long > REKOGNITION_SIDE_MAX || tooManyPixels(size)) throw new CannotCheck(TOO_MANY_PIXELS);
  if (short < REKOGNITION_SIDE_MIN) throw new CannotCheck('unreadable');

  const small = bytes.length <= REKOGNITION_BYTES_MAX;
  // A JPEG has no transparency.
  if (small && type === 'image/jpeg') return [bytes];

  // Reads the header only. A damaged file is read as far as it goes, here and in
  // the copy, as a browser does.
  const meta = await sharp(bytes, { failOn: 'none' })
    .metadata()
    .catch(() => {
      throw new CannotCheck('unreadable');
    });
  // The limits above hold only if the decoder sees the same frame.
  if (meta.width !== size.width || meta.height !== size.height) {
    throw new CannotCheck('unreadable');
  }
  if (small && !meta.hasAlpha) return [bytes];

  if (meta.isProgressive && size.width * size.height > WHOLE_DECODE_PIXELS_MAX) {
    throw new CannotCheck(TOO_MANY_PIXELS);
  }
  if (Math.round(short * Math.min(1, CHECK_COPY_SIDE / long)) < REKOGNITION_SIDE_MIN) {
    throw new CannotCheck('unreadable');
  }
  const onWhite = await copyOn('#ffffff', bytes);
  if (!meta.hasAlpha) return [onWhite];
  const onBlack = await copyOn('#000000', bytes);
  // The same on both: nothing shows through (most screenshots have an alpha
  // channel that is opaque everywhere), so one check is enough.
  return onWhite.equals(onBlack) ? [onWhite] : [onWhite, onBlack];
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
