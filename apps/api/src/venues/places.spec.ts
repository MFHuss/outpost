import {
  CachedPlacesProvider,
  GooglePlacesProvider,
  type PlaceCandidate,
  type PlacesProvider,
} from './places.js';

const near = { lat: 51.0447, lng: -114.0719 };
const hall: PlaceCandidate = {
  placeId: 'p1',
  name: 'Bridgeland Hall',
  address: '',
  lat: 0,
  lng: 0,
};

function counting(): PlacesProvider & { calls: number } {
  return {
    name: 'fake',
    calls: 0,
    async search() {
      this.calls += 1;
      return [hall];
    },
    async details() {
      return null;
    },
  };
}

describe('CachedPlacesProvider (T11)', () => {
  it('answers a repeated search from the cache', async () => {
    const inner = counting();
    const places = new CachedPlacesProvider(inner);
    await places.search('Bridgeland hall', near);
    expect(await places.search('  bridgeland HALL ', near)).toEqual([hall]);
    expect(inner.calls).toBe(1);
  });

  it('asks again once the entry is old, and stays bounded', async () => {
    let now = 0;
    const inner = counting();
    const places = new CachedPlacesProvider(inner, 1000, 2, () => now);
    await places.search('a hall', near);
    now = 2000;
    await places.search('a hall', near);
    expect(inner.calls).toBe(2);
    await places.search('b hall', near);
    await places.search('c hall', near);
    await places.search('a hall', near); // evicted by b and c
    expect(inner.calls).toBe(5);
  });
});

describe('GooglePlacesProvider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('drops direction and control characters from names a map listing carries (#103)', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        places: [
          {
            id: 'g1',
            displayName: { text: 'Bridgeland ‮Hall‬\n' },
            formattedAddress: '917 Centre Ave NE,⁦ Calgary',
            location: { latitude: 51.05, longitude: -114.04 },
          },
          // Nothing left once the characters go: not a place anyone can pick.
          { id: 'g2', displayName: { text: '‮⁩' }, location: { latitude: 1, longitude: 1 } },
        ],
      }),
    );
    const found = await new GooglePlacesProvider('key').search('bridgeland', near);
    expect(found).toEqual([
      expect.objectContaining({
        placeId: 'g1',
        name: 'Bridgeland Hall',
        address: '917 Centre Ave NE, Calgary',
      }),
    ]);
  });
});
