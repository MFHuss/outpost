import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { crc32, createDeflate, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { MediaModeration, NoModeration, RekognitionModerator, verdictFor } from './moderation.js';
import { dimensionsOf, isPlain, sniffImageType, stripMetadata } from './image-bytes.js';
import { imagesToCheck, plainCopy } from './shrink.js';
import { MAX_UPLOAD_BYTES } from './storage.js';

// Security review WRK-8: moderation fails closed. A confident label it doesn't
// know blocks the photo; only listed everyday categories may pass.
describe('verdictFor', () => {
  it('blocks a confident label it does not know', () => {
    expect(verdictFor([{ name: 'Some New Category', confidence: 91 }]).approved).toBe(false);
  });

  it('blocks known harmful categories', () => {
    for (const name of ['Explicit Nudity', 'Violence', 'Hate Symbols', 'Visually Disturbing']) {
      expect(verdictFor([{ name, confidence: 85 }]).approved).toBe(false);
    }
  });

  it('lets everyday categories and low-confidence labels through', () => {
    expect(
      verdictFor([
        { name: 'Alcohol', confidence: 97 },
        { name: 'Swimwear or Underwear', confidence: 88 },
        { name: 'Violence', confidence: 62 },
      ]).approved,
    ).toBe(true);
    expect(verdictFor([]).approved).toBe(true);
  });
});

describe('RekognitionModerator', () => {
  /** Stands in for Rekognition: objects to any image that is not one plain colour. */
  function moderator() {
    const m = new RekognitionModerator('us-west-2');
    const sent: Uint8Array[] = [];
    (m as unknown as { client: { send: unknown } }).client.send = async (c: {
      input: { Image: { Bytes: Uint8Array } };
    }) => {
      sent.push(c.input.Image.Bytes);
      const { channels } = await sharp(c.input.Image.Bytes).stats();
      const picture = channels.some((x) => x.stdev > 5);
      return { ModerationLabels: picture ? [{ Name: 'Explicit Nudity', Confidence: 99 }] : [] };
    };
    return { m, sent };
  }

  /** One flat colour, with the picture (noise) in the alpha channel only. */
  function hiddenInAlpha(grey: number, side: number) {
    const raw = Buffer.alloc(side * side * 4, grey);
    const alpha = randomBytes(side * side);
    for (let i = 0; i < alpha.length; i += 1) raw[i * 4 + 3] = alpha[i]!;
    return sharp(raw, { raw: { width: side, height: side, channels: 4 } })
      .png({ compressionLevel: 0 }) // quick, and large
      .toBuffer();
  }

  it('blocks a picture drawn only in the transparency, whatever the size or colour', async () => {
    for (const [grey, side] of [
      [0, 200],
      [128, 200],
      [255, 200],
      [128, 1200], // over 5 MB
    ] as const) {
      const bytes = await hiddenInAlpha(grey, side);
      expect(bytes.length > LIMIT).toBe(side === 1200);
      expect((await moderator().m.check({ bytes })).approved).toBe(false);
    }
  });

  it('turns down a photo it cannot check, without a call', async () => {
    const { m, sent } = moderator();
    expect(await m.check({ bytes: new Uint8Array(LIMIT + 1) })).toEqual({
      approved: false,
      labels: [{ name: 'unreadable', confidence: 100 }],
    });
    expect((await m.check({ bytes: pngHeader(800_000, 83) })).labels[0]!.name).toBe(
      'too_many_pixels',
    );
    expect(sent).toEqual([]);
  });
});

const LIMIT = 5 * 1024 * 1024;

function pngChunk(type: string, body: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  out.set(body, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** A 16-bit RGBA PNG that stops after its header: decoding any of it fails. */
function pngHeader(width: number, height: number): Buffer {
  const ihdr = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 16, 6, 0, 0, 0]);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
  ]);
}

/** An 8-bit RGBA PNG: a row of noise, then each row the one above plus `step`. */
async function upFilteredPng(width: number, height: number, step: number): Promise<Buffer> {
  const ihdr = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  // One row at a time: whole, it would be hundreds of megabytes.
  const row = Buffer.concat([Buffer.from([2]), Buffer.alloc(width * 4, step)]);
  function* rows() {
    yield Buffer.concat([Buffer.from([0]), randomBytes(width * 4)]);
    for (let y = 1; y < height; y += 1) yield row;
  }
  const idat: Buffer[] = [];
  for await (const part of Readable.from(rows()).pipe(createDeflate())) idat.push(part as Buffer);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', Buffer.concat(idat)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** An RGB colour profile with the sRGB primaries and any gamma. */
function profile(gamma: number): Buffer {
  const s15 = (...xs: number[]) => {
    const b = Buffer.alloc(xs.length * 4);
    xs.forEach((x, i) => b.writeInt32BE(Math.round(x * 65536), i * 4));
    return b;
  };
  const xyz = (...xs: number[]) =>
    Buffer.concat([Buffer.from('XYZ \0\0\0\0', 'latin1'), s15(...xs)]);
  const curve = Buffer.concat([Buffer.from('curv\0\0\0\0\0\0\0\x01', 'latin1'), Buffer.alloc(4)]);
  curve.writeUInt16BE(Math.round(gamma * 256), 12);
  const tags: [string, Buffer][] = [
    ['wtpt', xyz(0.9642, 1, 0.8249)],
    ['rXYZ', xyz(0.4361, 0.2225, 0.0139)],
    ['gXYZ', xyz(0.3851, 0.7169, 0.0971)],
    ['bXYZ', xyz(0.1431, 0.0606, 0.7141)],
    ['rTRC', curve],
    ['gTRC', curve],
    ['bTRC', curve],
  ];
  const head = Buffer.alloc(132 + tags.length * 12);
  head.writeUInt32BE(0x02100000, 8);
  head.write('mntrRGB XYZ ', 12, 'latin1');
  head.set([0x07, 0xea, 0, 1, 0, 1], 24); // 1 January 2026
  head.write('acsp', 36, 'latin1');
  head.set(s15(0.9642, 1, 0.8249), 68);
  head.writeUInt32BE(tags.length, 128);
  let at = head.length;
  tags.forEach(([name, body], i) => {
    head.write(name, 132 + i * 12, 'latin1');
    head.writeUInt32BE(at, 136 + i * 12);
    head.writeUInt32BE(body.length, 140 + i * 12);
    at += body.length;
  });
  head.writeUInt32BE(at, 0);
  return Buffer.concat([head, ...tags.map(([, body]) => body)]);
}

/** Puts chunks after a PNG's IHDR. */
const withChunks = (png: Buffer, ...chunks: Buffer[]) =>
  Buffer.concat([png.subarray(0, 33), ...chunks, png.subarray(33)]);
const iccp = (icc: Buffer) =>
  pngChunk('iCCP', Buffer.concat([Buffer.from('p\0\0', 'latin1'), deflateSync(icc)]));

function jpegWithProfile(jpeg: Buffer, icc: Buffer): Buffer {
  const head = Buffer.from('\xff\xe2\0\0ICC_PROFILE\0\x01\x01', 'latin1');
  head.writeUInt16BE(head.length - 2 + icc.length, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, icc, jpeg.subarray(2)]);
}

/** What the worker does with an upload before the check. */
const toPublish = (bytes: Uint8Array) => plainCopy(stripMetadata(bytes, sniffImageType(bytes)!));

describe('plainCopy (ADR 0063)', () => {
  /** Near-white noise: all but plain, unless a gamma or profile spreads it out. */
  const nearWhite = () =>
    sharp(Buffer.from(randomBytes(200 * 200 * 3).map((v) => 250 + (v % 6))), {
      raw: { width: 200, height: 200, channels: 3 },
    });
  const spread = async (bytes: Uint8Array) => (await sharp(bytes).stats()).channels[0]!.stdev;

  it('publishes a plain photo byte for byte', async () => {
    const jpeg = await nearWhite().jpeg().toBuffer();
    expect(Buffer.from(await toPublish(jpeg)).equals(jpeg)).toBe(true);
    // sharp writes a pixel size, which stripMetadata drops.
    const png = stripMetadata(await nearWhite().png().toBuffer(), 'image/png');
    expect(Buffer.from(await toPublish(png)).equals(png)).toBe(true);
  });

  it('publishes a PNG without the gamma that would bring out a hidden picture', async () => {
    const made = await nearWhite().png().toBuffer();
    const gamma = Buffer.from([0, 0, 1, 44]); // 0.003
    const bytes = withChunks(made, pngChunk('gAMA', gamma), pngChunk('cHRM', Buffer.alloc(32)));
    const file = Buffer.from(await toPublish(bytes));
    expect(isPlain(file, 'image/png')).toBe(true);
    expect(file.equals(stripMetadata(made, 'image/png'))).toBe(true);
  });

  it('checks and publishes the picture a colour profile brings out', async () => {
    const icc = profile(200);
    for (const bytes of [
      withChunks(await nearWhite().png().toBuffer(), iccp(icc)),
      jpegWithProfile(
        await nearWhite().jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer(),
        icc,
      ),
    ]) {
      expect(await spread(bytes)).toBeLessThan(5);
      const file = await toPublish(bytes);
      expect(await spread(file)).toBeGreaterThan(20);
      expect((await sharp(file).metadata()).icc).toBeUndefined();
      expect(await imagesToCheck(file)).toEqual([file]);
    }
  });

  it('keeps the colours of a Display P3 photo right in sRGB', async () => {
    const orange = { r: 200, g: 120, b: 60 };
    const p3 = await sharp({ create: { width: 100, height: 100, channels: 3, background: orange } })
      .withIccProfile('p3')
      .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
      .toBuffer();
    expect(await sharp(p3).metadata()).toHaveProperty('icc');
    const { channels } = await sharp(await toPublish(p3)).stats();
    expect(Math.abs(channels[0]!.mean - orange.r)).toBeLessThan(4);
    expect(Math.abs(channels[1]!.mean - orange.g)).toBeLessThan(4);
    expect(Math.abs(channels[2]!.mean - orange.b)).toBeLessThan(4);
  });

  it('turns a CMYK JPEG into an RGB one', async () => {
    const cmyk = await nearWhite().toColourspace('cmyk').jpeg().toBuffer();
    expect((await sharp(cmyk).metadata()).channels).toBe(4);
    const file = await toPublish(cmyk);
    expect((await sharp(file).metadata()).space).toBe('srgb');
    expect(isPlain(file, 'image/jpeg')).toBe(true);
  });

  it('keeps transparency, in a file of its own making', async () => {
    const half = { r: 200, g: 40, b: 90, alpha: 0.5 };
    const bytes = await sharp({
      create: { width: 100, height: 100, channels: 4, background: half },
    })
      .toColourspace('rgb16')
      .png()
      .toBuffer();
    const file = await toPublish(withChunks(bytes, iccp(profile(2.2))));
    const meta = await sharp(file).metadata();
    expect([meta.format, meta.hasAlpha, meta.depth, meta.icc]).toEqual([
      'png',
      true,
      'uchar',
      undefined,
    ]);
    expect(await imagesToCheck(file)).toHaveLength(2);
  });

  it('limits how large a redrawn file can get', async () => {
    // Every row repeats the first, which only the "up" filter says cheaply: a
    // small file holding 36 MB of pixels.
    const small = await upFilteredPng(9000, 1000, 0);
    expect(small.length).toBeLessThan(200_000);
    const file = await toPublish(small);
    expect(dimensionsOf(file, 'image/png')).toEqual({ width: 2560, height: 284 });
    expect(file.length).toBeLessThan(MAX_UPLOAD_BYTES);

    // Noise stays large at any filter.
    const noise = await sharp(randomBytes(1500 * 1500 * 4), {
      raw: { width: 1500, height: 1500, channels: 4 },
    })
      .png({ compressionLevel: 0 })
      .toBuffer();
    await expect(toPublish(noise)).rejects.toMatchObject({ label: 'too_many_pixels' });
  }, 30_000);

  it('refuses from the header what it would have to decode', async () => {
    await expect(plainCopy(pngHeader(800_000, 83))).rejects.toMatchObject({
      label: 'too_many_pixels',
    });
  });
});

describe('imagesToCheck (ADR 0063)', () => {
  const flat = (width: number, height: number, alpha?: number) =>
    sharp({
      create: {
        width,
        height,
        channels: alpha === undefined ? 3 : 4,
        background: { r: 128, g: 128, b: 128, alpha: alpha ?? 1 },
      },
    });
  const greyOf = async (image: Uint8Array) =>
    Math.round((await sharp(image).stats()).channels[0]!.mean);

  it('sends a small photo as it is', async () => {
    for (const bytes of [
      await flat(100, 100).jpeg().toBuffer(),
      stripMetadata(await flat(100, 100).png().toBuffer(), 'image/png'),
    ]) {
      expect(await imagesToCheck(bytes)).toEqual([bytes]);
    }
  });

  it('makes a smaller copy of a photo over the byte limit', async () => {
    const bytes = await flat(2400, 1200).png({ compressionLevel: 0 }).toBuffer();
    expect(bytes.length).toBeGreaterThan(LIMIT);
    const copies = await imagesToCheck(bytes);
    expect(copies).toHaveLength(1);
    expect(copies[0]!.length).toBeLessThan(LIMIT);
    const meta = await sharp(copies[0]!).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 2048, 1024]);
  });

  it('lays a transparent PNG on white and on black', async () => {
    const copies = await imagesToCheck(await flat(100, 100, 0).png().toBuffer());
    expect(await Promise.all(copies.map(greyOf))).toEqual([255, 0]);
  });

  it('sees transparency given as one see-through colour', async () => {
    const png = await flat(100, 100).png().toBuffer();
    // After the signature (8 bytes) and IHDR (25): grey 128 is transparent.
    const keyed = Buffer.concat([
      png.subarray(0, 33),
      pngChunk('tRNS', Buffer.from([0, 128, 0, 128, 0, 128])),
      png.subarray(33),
    ]);
    expect(await Promise.all((await imagesToCheck(keyed)).map(greyOf))).toEqual([255, 0]);
  });

  it('checks a screenshot with an opaque alpha channel once', async () => {
    const copies = await imagesToCheck(await flat(1170, 2532, 1).png().toBuffer());
    expect(copies).toHaveLength(1);
  });

  it('refuses from the header alone, before anything is decoded', async () => {
    for (const [width, height, label] of [
      [800_000, 83, 'too_many_pixels'],
      [65_536, 1024, 'too_many_pixels'],
      [10_001, 100, 'too_many_pixels'],
      [9000, 9000, 'too_many_pixels'],
      [500, 79, 'unreadable'],
    ] as const) {
      await expect(imagesToCheck(pngHeader(width, height))).rejects.toMatchObject({ label });
    }
  });

  it('refuses a transparent file it would decode whole, or that is too thin once smaller', async () => {
    const interlaced = await flat(3000, 2800, 0.5)
      .png({ progressive: true, compressionLevel: 1 })
      .toBuffer();
    expect(interlaced.length).toBeLessThan(LIMIT);
    await expect(imagesToCheck(interlaced)).rejects.toMatchObject({ label: 'too_many_pixels' });
    const thin = await flat(9000, 100, 0.5).png().toBuffer();
    await expect(imagesToCheck(thin)).rejects.toMatchObject({ label: 'unreadable' });
  });

  // With a thread per core, the largest photo accepted took 461 MB, not 210 (ADR 0063).
  it('decodes on one thread and keeps nothing', () => {
    expect(sharp.concurrency()).toBe(1);
    expect(sharp.cache().memory.max).toBe(0);
  });

  it('keeps going after a failure', async () => {
    const [bad, good] = await Promise.allSettled([
      imagesToCheck(new Uint8Array(10)),
      imagesToCheck(await flat(100, 100).jpeg().toBuffer()),
    ]);
    expect([bad.status, good.status]).toEqual(['rejected', 'fulfilled']);
  });
});

// B095: the verdict is recorded before the upload is discarded, so a retry after
// a failure in between does not reject an approved photo and orphan its copy.
describe('MediaModeration.moderate', () => {
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0xff, 0xd9,
  ]);

  function setup(verdicts: boolean[] = [], upload: Uint8Array = jpeg) {
    const published: Uint8Array[] = [];
    const checked: Uint8Array[] = [];
    const row = { id: 'm1', mime: 'image/jpeg', byteSize: 16, moderationStatus: 'pending' };
    const ops: string[] = [];
    let failUpdate = true;
    let uploaded = true;
    const save = async ({ data }: { data: { moderationStatus: string } }) => {
      if (failUpdate) {
        failUpdate = false;
        throw new Error('connection reset');
      }
      ops.push(`status:${data.moderationStatus}`);
      row.moderationStatus = data.moderationStatus;
      return { count: 1 };
    };
    const prisma = {
      media: { findUnique: async () => ({ ...row }), updateMany: save, update: save },
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
    };
    const storage = {
      readUpload: async (): Promise<{ bytes: Uint8Array } | null> =>
        uploaded ? { bytes: upload } : null,
      putPublic: async (_id: string, _mime: string, bytes: Uint8Array) => {
        ops.push('putPublic');
        published.push(bytes);
      },
      deletePublic: async () => void ops.push('deletePublic'),
      discardUpload: async () => {
        uploaded = false;
        ops.push('discardUpload');
      },
    };
    const logger = { setContext: () => {}, info: () => {} };
    // Each check gives the next verdict in the list; approve once it runs out.
    const moderator = {
      check: async ({ bytes }: { bytes: Uint8Array }) => {
        checked.push(bytes);
        return { approved: verdicts.shift() ?? true, labels: [] };
      },
    };
    const moderation = new MediaModeration(
      prisma as never,
      storage as never,
      verdicts.length ? (moderator as never) : new NoModeration(),
      logger as never,
      { add: async () => {} } as never,
    );
    return { moderation, ops, row, published, checked, storage, prisma };
  }

  it('publishes the same redrawn file it checked when an upload has a colour profile', async () => {
    const plain = await sharp({
      create: { width: 100, height: 100, channels: 3, background: '#c06040' },
    })
      .jpeg()
      .toBuffer();
    const { moderation, published, checked } = setup(
      [true, true],
      jpegWithProfile(plain, profile(2.2)),
    );
    await expect(moderation.moderate('m1')).rejects.toThrow('connection reset');
    expect(published).toHaveLength(1);
    expect(published).toEqual(checked);
    expect(isPlain(published[0]!, 'image/jpeg')).toBe(true);
  });

  it('keeps the upload until the verdict is saved, so a retry approves it', async () => {
    const { moderation, ops, row } = setup();
    await expect(moderation.moderate('m1')).rejects.toThrow('connection reset');
    expect(ops).not.toContain('discardUpload');
    await moderation.moderate('m1');
    expect(row.moderationStatus).toBe('approved');
    expect(ops).toEqual(['putPublic', 'putPublic', 'status:approved', 'discardUpload']);
  });

  // B135: an earlier run published the photo, then failed before saving its
  // verdict; the retry turns it down, so the public copy must go too.
  it('deletes the public copy when a retry rejects a photo an earlier run published', async () => {
    const { moderation, ops, row } = setup([true, false]);
    await expect(moderation.moderate('m1')).rejects.toThrow('connection reset');
    await moderation.moderate('m1');
    expect(row.moderationStatus).toBe('rejected');
    expect(ops).toEqual(['putPublic', 'status:rejected', 'deletePublic', 'discardUpload']);
  });

  it('deletes the public copy when a retry refuses the file before the check', async () => {
    const { moderation, ops, row, storage } = setup();
    await expect(moderation.moderate('m1')).rejects.toThrow('connection reset');
    storage.readUpload = async () => ({ bytes: new Uint8Array([1, 2, 3]) });
    await moderation.moderate('m1');
    expect(row.moderationStatus).toBe('rejected');
    expect(ops).toEqual(['putPublic', 'status:rejected', 'deletePublic', 'discardUpload']);
  });

  it('keeps the public copy when another run approved the photo and took the upload', async () => {
    const { moderation, ops, row, storage, prisma } = setup();
    storage.readUpload = async () => {
      row.moderationStatus = 'approved';
      return null;
    };
    prisma.media.updateMany = async () => ({ count: 0 });
    await moderation.moderate('m1');
    expect(ops).not.toContain('deletePublic');
  });

  it('tries the public delete again on a retry of a rejected photo', async () => {
    const { moderation, ops, row } = setup();
    row.moderationStatus = 'rejected';
    await moderation.moderate('m1');
    expect(ops).toEqual(['deletePublic', 'discardUpload']);
  });
});
