import { MalformedImage, sniffImageType, stripMetadata } from './image-bytes.js';

// Security review WRK-8: uploads are checked by their bytes, and camera and
// location metadata never reaches the public copy.

const seg = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 0xff,
  ...body,
];
const ascii = (s: string) => [...Buffer.from(s, 'latin1')];

/** A JPEG's structure with stand-in scan data: enough for segment handling. */
function jpeg(...segments: number[][]) {
  return new Uint8Array([
    0xff,
    0xd8,
    ...segments.flat(),
    ...seg(0xda, [1, 1, 0, 0, 0x3f, 0]),
    0x12,
    0x34,
    0xff,
    0x00,
    0x56,
    0xff,
    0xd9,
  ]);
}

const jfif = seg(0xe0, ascii('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
const exif = seg(0xe1, ascii('Exif\0\0GPSLatitude 51.0447 Calgary'));
const xmp = seg(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Maya</x:xmpmeta>'));
const iptc = seg(0xed, ascii('Photoshop 3.0\0Caption: Maya at home'));
const comment = seg(0xfe, ascii('taken at 123 Home St'));
const icc = seg(0xe2, ascii('ICC_PROFILE\0\x01\x01colour'));
const quant = seg(0xdb, [0, ...Array(64).fill(1)]);

function png(...chunks: [string, number[]][]) {
  const parts = [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]];
  for (const [type, data] of [['IHDR', Array(13).fill(0)], ...chunks, ['IEND', []]] as [
    string,
    number[],
  ][]) {
    const len = data.length;
    parts.push([len >>> 24, (len >> 16) & 255, (len >> 8) & 255, len & 255]);
    parts.push(ascii(type), data, [0, 0, 0, 0]);
  }
  return new Uint8Array(parts.flat());
}

const text = (b: Uint8Array) => Buffer.from(b).toString('latin1');

describe('sniffImageType', () => {
  it('knows JPEG and PNG by their bytes, and nothing else', () => {
    expect(sniffImageType(jpeg())).toBe('image/jpeg');
    expect(sniffImageType(png())).toBe('image/png');
    expect(sniffImageType(new Uint8Array(ascii('RIFF\0\0\0\0WEBPVP8 ')))).toBeNull();
    expect(sniffImageType(new Uint8Array(ascii('<svg onload=alert(1)>')))).toBeNull();
    expect(sniffImageType(new Uint8Array([]))).toBeNull();
  });
});

describe('stripMetadata', () => {
  it('removes EXIF (with GPS), XMP, IPTC and comments from a JPEG, keeping the rest', () => {
    const input = jpeg(jfif, exif, xmp, iptc, comment, icc, quant);
    const out = stripMetadata(input, 'image/jpeg');
    expect(text(out)).not.toMatch(/GPSLatitude|xmpmeta|Caption|Home St/);
    expect(out).toEqual(jpeg(jfif, icc, quant));
    expect(sniffImageType(out)).toBe('image/jpeg');
  });

  it('drops vendor and multi-picture blocks that are not on the allow-list', () => {
    const gopro = seg(0xe6, ascii('GoPro GPS5 51.0447 -114.0719'));
    const mpf = seg(0xe2, ascii('MPF\0II*\0depth map at Bridgeland'));
    const out = stripMetadata(jpeg(jfif, gopro, mpf, icc, quant), 'image/jpeg');
    expect(text(out)).not.toMatch(/GPS5|Bridgeland/);
    expect(out).toEqual(jpeg(jfif, icc, quant));
  });

  it('cuts everything after the first image ends', () => {
    const first = jpeg(jfif, quant);
    const second = jpeg(exif, quant);
    const trailer = new Uint8Array(ascii('ftypmp4 motion photo'));
    const input = new Uint8Array([...first, ...second, ...trailer]);
    expect(stripMetadata(input, 'image/jpeg')).toEqual(first);
  });

  it('keeps escaped bytes, restart markers and later scans of the image', () => {
    const scan = seg(0xda, [1, 1, 0, 0, 0x3f, 0]);
    const dht = seg(0xc4, [0x10, ...Array(16).fill(0)]);
    const input = new Uint8Array([
      0xff,
      0xd8,
      ...jfif,
      ...quant,
      ...scan,
      0x11,
      0xff,
      0x00,
      0x22,
      0xff,
      0xd0,
      0x33,
      ...dht,
      ...exif,
      ...scan,
      0x44,
      0xff,
      0xd9,
    ]);
    const expected = new Uint8Array([
      0xff,
      0xd8,
      ...jfif,
      ...quant,
      ...scan,
      0x11,
      0xff,
      0x00,
      0x22,
      0xff,
      0xd0,
      0x33,
      ...dht,
      ...scan,
      0x44,
      0xff,
      0xd9,
    ]);
    expect(stripMetadata(input, 'image/jpeg')).toEqual(expected);
  });

  it('leaves a JPEG without metadata unchanged', () => {
    const input = jpeg(jfif, quant);
    expect(stripMetadata(input, 'image/jpeg')).toEqual(input);
  });

  it('removes text, EXIF and time chunks from a PNG', () => {
    const input = png(
      ['tEXt', ascii('Author\0Maya')],
      ['iTXt', ascii('Location\0\0\0\0\0Bridgeland')],
      ['eXIf', ascii('MM\0*GPS')],
      ['tIME', [7, 234, 12, 11, 0, 0, 0]],
      ['IDAT', [1, 2, 3]],
    );
    const out = stripMetadata(input, 'image/png');
    expect(text(out)).not.toMatch(/Maya|Bridgeland|GPS/);
    expect(out).toEqual(png(['IDAT', [1, 2, 3]]));
  });

  it('flattens an animated PNG to the still image moderation sees', () => {
    // An APNG whose default image is not part of the animation: a browser plays
    // only the fdAT frames. Without acTL, fcTL and fdAT every browser shows IDAT.
    const input = png(
      ['acTL', [0, 0, 0, 1, 0, 0, 0, 0]],
      ['IDAT', [1, 2, 3]],
      ['fcTL', Array(26).fill(0)],
      ['fdAT', [0, 0, 0, 1, 9, 9, 9]],
    );
    expect(stripMetadata(input, 'image/png')).toEqual(png(['IDAT', [1, 2, 3]]));
  });

  it('keeps the PNG chunks that change how the image looks, and drops the rest', () => {
    const keep: [string, number[]][] = [
      ['sRGB', [0]],
      ['gAMA', [0, 0, 0xb1, 0x8f]],
      ['PLTE', [0, 0, 0]],
      ['tRNS', [0]],
      ['IDAT', [1, 2, 3]],
    ];
    const input = png(keep[0]!, ['caNv', ascii('Maya')], ...keep.slice(1), ['prVt', [1]]);
    expect(stripMetadata(input, 'image/png')).toEqual(png(...keep));
  });

  it('refuses a PNG with a critical chunk no browser knows, or with no image data', () => {
    expect(() => stripMetadata(png(['IDAT', [1]], ['ZZZZ', [1]]), 'image/png')).toThrow(
      MalformedImage,
    );
    expect(() => stripMetadata(png(), 'image/png')).toThrow(MalformedImage);
  });

  it('refuses files that do not parse', () => {
    const cut = jpeg(jfif, exif).subarray(0, 12);
    expect(() => stripMetadata(cut, 'image/jpeg')).toThrow(MalformedImage);
    expect(() => stripMetadata(png().subarray(0, 20), 'image/png')).toThrow(MalformedImage);
  });
});
