import { randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { MediaModeration, NoModeration, RekognitionModerator, verdictFor } from './moderation.js';
import { imagesToCheck } from './shrink.js';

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
      .png()
      .toBuffer();
  }

  it('blocks a picture drawn only in the transparency, whatever the size or colour', async () => {
    for (const [grey, side] of [
      [0, 200],
      [128, 200],
      [255, 200],
      [128, 2500], // over 5 MB
    ] as const) {
      const bytes = await hiddenInAlpha(grey, side);
      expect(bytes.length > LIMIT).toBe(side === 2500);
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
      await flat(100, 100).png().toBuffer(),
    ]) {
      expect(await imagesToCheck(bytes)).toEqual([bytes]);
    }
  });

  it('makes a smaller copy of a photo over the byte limit', async () => {
    const [width, height] = [2400, 1200];
    // Noise does not compress.
    const bytes = await sharp(randomBytes(width * height * 3), {
      raw: { width, height, channels: 3 },
    })
      .png()
      .toBuffer();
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
    const interlaced = await flat(5000, 4000, 0.5).png({ progressive: true }).toBuffer();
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

  function setup(verdicts: boolean[] = []) {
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
      readUpload: async () => (uploaded ? { bytes: jpeg } : null),
      putPublic: async () => void ops.push('putPublic'),
      deletePublic: async () => void ops.push('deletePublic'),
      discardUpload: async () => {
        uploaded = false;
        ops.push('discardUpload');
      },
    };
    const logger = { setContext: () => {}, info: () => {} };
    // Each check gives the next verdict in the list; approve once it runs out.
    const moderator = {
      check: async () => ({ approved: verdicts.shift() ?? true, labels: [] }),
    };
    const moderation = new MediaModeration(
      prisma as never,
      storage as never,
      verdicts.length ? (moderator as never) : new NoModeration(),
      logger as never,
      { add: async () => {} } as never,
    );
    return { moderation, ops, row };
  }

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

  it('tries the public delete again on a retry of a rejected photo', async () => {
    const { moderation, ops, row } = setup();
    row.moderationStatus = 'rejected';
    await moderation.moderate('m1');
    expect(ops).toEqual(['deletePublic', 'discardUpload']);
  });
});
