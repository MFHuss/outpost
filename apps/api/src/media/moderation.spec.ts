import { MediaModeration, NoModeration, verdictFor } from './moderation.js';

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
    const { RekognitionModerator } = await import('./moderation.js');
    const verdict = await new RekognitionModerator('ca-west-1').check({
      bytes: new Uint8Array(6 * 1024 * 1024),
      bucket: 'media',
      key: 'uploads/x',
    });
    expect(verdict.approved).toBe(false);
  });
});

// B095: the verdict is recorded before the upload is discarded, so a retry after
// a failure in between does not reject an approved photo and orphan its copy.
describe('MediaModeration.moderate', () => {
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0xff, 0xd9,
  ]);

  function setup() {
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
    const moderation = new MediaModeration(
      prisma as never,
      storage as never,
      new NoModeration(),
      { MEDIA_BUCKET: 'media' } as never,
      logger as never,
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
});
