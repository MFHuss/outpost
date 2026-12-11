/**
 * Byte-level checks on uploaded photos, in plain code with no image library
 * (security review 2026-12, WRK-8):
 * - `sniffImageType` reads the file's magic bytes, so a file is what it says;
 * - `stripMetadata` removes the parts of a JPEG or PNG that carry camera,
 *   location and editing data (EXIF with GPS, XMP, IPTC, comments, text
 *   chunks) and keeps the image itself byte for byte.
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

export function stripMetadata(bytes: Uint8Array, type: ImageType): Uint8Array {
  return type === 'image/jpeg' ? stripJpeg(bytes) : stripPng(bytes);
}

/**
 * JPEG segments dropped: APP1 (EXIF, including GPS, and XMP), APP12 and APP13
 * (Photoshop and IPTC captions, names, places) and COM (comments). Kept: APP0
 * (JFIF), APP2 (ICC colour profile), APP14 (Adobe colour transform), and every
 * segment the decoder needs. From the start of scan on, bytes are copied as is.
 */
const JPEG_DROP = new Set([0xe1, 0xec, 0xed, 0xfe]);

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
    // Markers with no length: TEM and RST0..7. EOI ends the file.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(bytes.subarray(i, m + 1));
      i = m + 1;
      continue;
    }
    if (marker === 0xd9) {
      out.push(bytes.subarray(i, m + 1));
      return concat(out);
    }
    if (m + 2 >= bytes.length) throw new MalformedImage('JPEG segment length missing');
    const length = (bytes[m + 1]! << 8) | bytes[m + 2]!;
    if (length < 2) throw new MalformedImage('JPEG segment too short');
    const end = m + 1 + length;
    if (end > bytes.length) throw new MalformedImage('JPEG segment runs past the end');
    if (marker === 0xda) {
      // Start of scan: the rest is image data (and any later scans), kept whole.
      out.push(bytes.subarray(i));
      return concat(out);
    }
    if (!JPEG_DROP.has(marker)) out.push(bytes.subarray(i, end));
    i = end;
  }
  throw new MalformedImage('JPEG has no image data');
}

/** PNG chunks dropped: text of every kind, EXIF and the modification time. */
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

function stripPng(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Uint8Array[] = [bytes.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= bytes.length) {
    const length = view.getUint32(i);
    const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    const end = i + 12 + length;
    if (end > bytes.length) throw new MalformedImage('PNG chunk runs past the end');
    if (!PNG_DROP.has(type)) out.push(bytes.subarray(i, end));
    i = end;
    if (type === 'IEND') return concat(out);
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
