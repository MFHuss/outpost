import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  requestForegroundPermissionsAsync: vi.fn(async () => ({ status: 'granted' })),
  getProviderStatusAsync: vi.fn(),
  getLastKnownPositionAsync: vi.fn(async () => null),
  getCurrentPositionAsync: vi.fn(async () => ({
    coords: { latitude: 51.07512, longitude: -114.16034 },
  })),
}));

const Location = await import('expo-location');
const { locate } = await import('./locate');
const phone = (status: object) =>
  vi.mocked(Location.getProviderStatusAsync).mockResolvedValue(status as never);

describe('locate', () => {
  beforeEach(() => vi.mocked(Location.getCurrentPositionAsync).mockClear());

  it('uses GPS, with no settings question, when an Android phone has no network location', async () => {
    phone({ locationServicesEnabled: true, networkAvailable: false });
    expect(await locate()).toEqual({ status: 'found', lat: 51.08, lng: -114.16 });
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({
      accuracy: Location.Accuracy.High,
      mayShowUserSettingsDialog: false,
    });
  });

  it('stays on the lower accuracy on iOS', async () => {
    phone({ locationServicesEnabled: true });
    await locate();
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({
      accuracy: Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    });
  });

  it('stops waiting, and says off only when location is off', async () => {
    phone({ locationServicesEnabled: true, networkAvailable: false });
    vi.mocked(Location.getCurrentPositionAsync).mockReturnValueOnce(new Promise(() => {}));
    expect(await locate(5)).toEqual({ status: 'notFound' });

    phone({ locationServicesEnabled: false });
    vi.mocked(Location.getCurrentPositionAsync).mockRejectedValueOnce(new Error('off'));
    expect(await locate()).toEqual({ status: 'off' });

    vi.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({
      status: 'denied',
    } as never);
    expect(await locate()).toEqual({ status: 'off' });
  });
});
