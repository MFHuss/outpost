import { CachedPlacesProvider, type PlaceCandidate, type PlacesProvider } from './places.js';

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
