import { describe, expect, it } from 'vitest';
import type { MediaUrls } from '../media/media.js';
import { toPerson } from './person.js';

const urls = { url: () => null } as unknown as MediaUrls;

describe('toPerson', () => {
  it('names someone who deleted their account, and gives no username to link to', () => {
    expect(toPerson(null, urls)).toEqual({
      displayName: 'Former member',
      username: '',
      avatarUrl: null,
    });
  });
});
