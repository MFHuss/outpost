import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { MediaModeration, NoModeration, RekognitionModerator, verdictFor } from './moderation.js';
import { shrinkForCheck } from './shrink.js';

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
  it('refuses to read a large upload from S3 without a pinned version', async () => {
    const verdict = await new RekognitionModerator('us-west-2', 'us-west-2').check({
      bytes: new Uint8Array(6 * 1024 * 1024),
      bucket: 'media',
      key: 'uploads/x',
    });
    expect(verdict.approved).toBe(false);
  });

  // ADR 0063: Rekognition cannot read a bucket in another region.
  describe('by region', () => {
    const LIMIT = 5 * 1024 * 1024;
    const at = { bucket: 'media', key: 'uploads/x', versionId: 'v1' };

    function moderator(region: string) {
      const m = new RekognitionModerator(region, 'ca-west-1');
      const sent: { Bytes?: Uint8Array; S3Object?: { Version?: string } }[] = [];
      (m as unknown as { client: { send: unknown } }).client.send = async (c: {
        input: { Image: (typeof sent)[number] };
      }) => {
        sent.push(c.input.Image);
        return { ModerationLabels: [] };
      };
      return { m, sent };
    }

    /** Noise does not compress, so this PNG is over the byte limit. */
    const bigPng = (progressive = false) =>
      sharp(randomBytes(1600 * 1200 * 3), { raw: { width: 1600, height: 1200, channels: 3 } })
        .png({ progressive })
        .toBuffer();

    it('sends a small photo as it is', async () => {
      const { m, sent } = moderator('us-west-2');
      const bytes = new Uint8Array([1, 2, 3]);
      expect((await m.check({ bytes, ...at })).approved).toBe(true);
      expect(sent).toEqual([{ Bytes: bytes }]);
    });

    it('sends a smaller copy of a large photo to another region, never a bucket reference', async () => {
      const bytes = await bigPng();
      expect(bytes.length).toBeGreaterThan(LIMIT);
      const { m, sent } = moderator('us-west-2');
      expect((await m.check({ bytes, ...at })).approved).toBe(true);
      expect(sent[0]!.S3Object).toBeUndefined();
      expect(sent[0]!.Bytes!.length).toBeLessThan(LIMIT);
      const meta = await sharp(sent[0]!.Bytes!).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1600, 1200]);
    });

    it('reads a large photo from the bucket in the same region', async () => {
      const { m, sent } = moderator('ca-west-1');
      await m.check({ bytes: new Uint8Array(LIMIT + 1), ...at });
      expect(sent[0]).toEqual({ S3Object: { Bucket: 'media', Name: 'uploads/x', Version: 'v1' } });
    });

    it('turns down a large photo it cannot make a copy of, without a call', async () => {
      const { m, sent } = moderator('us-west-2');
      expect(await m.check({ bytes: new Uint8Array(LIMIT + 1), ...at })).toEqual({
        approved: false,
        labels: [{ name: 'unreadable', confidence: 100 }],
      });
      expect(sent).toEqual([]);
    });
  });
});

describe('shrinkForCheck (ADR 0063)', () => {
  const blank = (width: number, height: number, channels: 3 | 4 = 3) =>
    sharp({
      create: { width, height, channels, background: { r: 255, g: 255, b: 255, alpha: 0 } },
    });

  it('fits the copy inside the longest side it checks', async () => {
    const meta = await sharp(
      await shrinkForCheck(await blank(5000, 2500).jpeg().toBuffer()),
    ).metadata();
    expect([meta.width, meta.height]).toEqual([2048, 1024]);
  });

  it('puts transparent parts on grey', async () => {
    const copy = await shrinkForCheck(await blank(100, 100, 4).png().toBuffer());
    const { channels } = await sharp(copy).stats();
    expect(Math.round(channels[0]!.mean)).toBe(128);
  });

  it('refuses a frame that would be decoded whole in memory', async () => {
    const bytes = await blank(5000, 4000).png({ progressive: true }).toBuffer();
    await expect(shrinkForCheck(bytes)).rejects.toMatchObject({ label: 'too_many_pixels' });
  });

  it('keeps going after a failure', async () => {
    const [bad, good] = await Promise.allSettled([
      shrinkForCheck(new Uint8Array(10)),
      shrinkForCheck(await blank(100, 100).jpeg().toBuffer()),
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
      { MEDIA_BUCKET: 'media' } as never,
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
