/**
 * Byte-level checks on uploaded photos, in plain code with no image library
 * (security review 2026-12, WRK-8):
 * - `sniffImageType` reads the file's magic bytes, so a file is what it says;
 * - `stripMetadata` removes the parts of a JPEG or PNG that carry camera,
 *   location and editing data (EXIF with GPS, XMP, IPTC, comments, text
 *   chunks) and keeps the image itself byte for byte;
 * - it also keeps only the first image: what is moderated is what people see
 *   (no second JPEG after the first, no animation frames in a PNG).
 * Anything that doesn't parse cleanly throws, and the photo is rejected.
 */

export type ImageType = 'image/jpeg' | 'image/png';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function sniffImageType(bytes: Uint8Array): ImageType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return 'image/png';
  return null;
}

export class MalformedImage extends Error {}

/**
 * The most pixels a photo may have: 2^26, about 67 million. A 50-megapixel phone
 * photo (8160 x 6144, 50.1 million) and a 64-megapixel one (9248 x 6936, 64.1
 * million) fit; the 108- and 200-megapixel modes of some phones do not. Decoding
 * one takes width x height x 4 bytes (about 268 MB at the limit) on every device
 * that shows it. The 8 MiB file limit (storage.ts) is usually reached first.
 */
export const MAX_PIXELS = 2 ** 26;

/** The rejection label (and `MediaDto.rejection`) for a photo over MAX_PIXELS. */
export const TOO_MANY_PIXELS = 'too_many_pixels';

export function tooManyPixels(size: { width: number; height: number } | null): boolean {
  return !!size && size.width * size.height > MAX_PIXELS;
}

/**
 * The pixel size of a JPEG (its first SOFn frame header) or a PNG (IHDR), for
 * laying out a gallery before the image loads. Null when it can't be read; the
 * caller stores nothing then. EXIF orientation is not applied: the metadata is
 * stripped, and the apps upload upright pixels.
 */
export function dimensionsOf(
  bytes: Uint8Array,
  type: ImageType,
): { width: number; height: number } | null {
  const u16 = (i: number) => (bytes[i]! << 8) | bytes[i + 1]!;
  if (type === 'image/png') {
    // Signature (8), chunk length (4), "IHDR" (4), then width and height (4 each).
    if (bytes.length < 24) return null;
    const ihdr = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
    if (ihdr !== 'IHDR') return null;
    const u32 = (i: number) => ((bytes[i]! << 24) | (bytes[i + 1]! << 16) | u16(i + 2)) >>> 0;
    const width = u32(16);
    const height = u32(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end, or scan data before a frame
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const length = u16(i + 2);
    if (length < 2) return null;
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (i + 9 > bytes.length) return null;
      const height = u16(i + 5);
      const width = u16(i + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    i += 2 + length;
  }
  return null;
}

export function stripMetadata(bytes: Uint8Array, type: ImageType): Uint8Array {
  return type === 'image/jpeg' ? stripJpeg(bytes) : stripPng(bytes);
}

/**
 * JPEG segments kept: an allow-list, so a vendor block nobody listed (GoPro's
 * APP6 GPS track, APP2 multi-picture data) can't slip through. Kept: APP0
 * (JFIF), APP2 only when it is an ICC colour profile, APP14 (Adobe colour
 * transform), and every non-APP segment the decoder needs. Dropped: every other
 * APPn (EXIF and XMP in APP1, IPTC in APP13) and COM. The file ends at the
 * first EOI: anything after it (a phone's second image or motion-photo video,
 * each with its own metadata, or an appended payload) is cut, since moderation
 * only sees the first image.
 */
const ICC_PROFILE = [...'ICC_PROFILE\0'].map((c) => c.charCodeAt(0));

function keepJpegSegment(marker: number, bytes: Uint8Array, bodyAt: number, end: number) {
  if (marker === 0xfe) return false;
  if (marker < 0xe0 || marker > 0xef) return true;
  if (marker === 0xe0 || marker === 0xee) return true;
  if (marker === 0xe2) {
    return (
      end - bodyAt >= ICC_PROFILE.length && ICC_PROFILE.every((b, k) => bytes[bodyAt + k] === b)
    );
  }
  return false;
}

const isRst = (m: number) => m >= 0xd0 && m <= 0xd7;

function stripJpeg(bytes: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) throw new MalformedImage('JPEG marker expected');
    // Fill bytes: a marker may be preceded by any number of 0xFF.
    let m = i + 1;
    while (m < bytes.length && bytes[m] === 0xff) m += 1;
    if (m >= bytes.length) throw new MalformedImage('JPEG ends inside a marker');
    const marker = bytes[m]!;
    if (marker === 0xd9) {
      out.push(new Uint8Array([0xff, 0xd9]));
      return concat(out);
    }
    if (marker === 0x01 || isRst(marker)) {
      out.push(bytes.subarray(i, m + 1));
      i = m + 1;
      continue;
    }
    if (m + 2 >= bytes.length) throw new MalformedImage('JPEG segment length missing');
    const length = (bytes[m + 1]! << 8) | bytes[m + 2]!;
    if (length < 2) throw new MalformedImage('JPEG segment too short');
    const end = m + 1 + length;
    if (end > bytes.length) throw new MalformedImage('JPEG segment runs past the end');
    if (keepJpegSegment(marker, bytes, m + 3, end)) out.push(bytes.subarray(i, end));
    i = end;
    if (marker === 0xda) {
      // Entropy-coded data follows the scan header, up to the next real marker.
      // Inside it, FF 00 is an escaped FF byte and FF D0..D7 are restart markers.
      let j = i;
      for (;;) {
        if (j >= bytes.length) throw new MalformedImage('JPEG scan has no end');
        if (bytes[j] !== 0xff) {
          j += 1;
          continue;
        }
        let k = j + 1;
        while (k < bytes.length && bytes[k] === 0xff) k += 1;
        if (k >= bytes.length) throw new MalformedImage('JPEG scan has no end');
        if (bytes[k] === 0x00 || isRst(bytes[k]!)) {
          j = k + 1;
          continue;
        }
        break;
      }
      out.push(bytes.subarray(i, j));
      i = j;
    }
  }
  throw new MalformedImage('JPEG has no end');
}

/**
 * PNG chunks kept: an allow-list, as for JPEG. Kept: the critical chunks (IHDR,
 * PLTE, IDAT, IEND) and the ancillary ones that change how the image looks
 * (transparency, gamma, colour space and profile, significant bits, pixel size,
 * background). Dropped: text of every kind, EXIF, the modification time, private
 * vendor chunks, and the animation chunks (acTL, fcTL, fdAT). Dropping those
 * flattens an animated PNG to its default image, the one moderation checks: a
 * browser would otherwise play frames moderation never saw. A critical chunk
 * not on the list (one a browser can't skip) makes the file malformed.
 */
const PNG_KEEP = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'pHYs',
  'bKGD',
]);

const isCritical = (type: string) => type.charCodeAt(0) >= 0x41 && type.charCodeAt(0) <= 0x5a;

function stripPng(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Uint8Array[] = [bytes.subarray(0, 8)];
  let i = 8;
  let hasImageData = false;
  while (i + 12 <= bytes.length) {
    const length = view.getUint32(i);
    const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    const end = i + 12 + length;
    if (end > bytes.length) throw new MalformedImage('PNG chunk runs past the end');
    if (i === 8 && type !== 'IHDR') throw new MalformedImage('PNG does not start with IHDR');
    if (PNG_KEEP.has(type)) out.push(bytes.subarray(i, end));
    else if (isCritical(type)) throw new MalformedImage('PNG has an unknown critical chunk');
    if (type === 'IDAT') hasImageData = true;
    i = end;
    if (type === 'IEND') {
      if (!hasImageData) throw new MalformedImage('PNG has no image data');
      return concat(out);
    }
  }
  throw new MalformedImage('PNG has no end chunk');
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
