import * as Location from 'expo-location';
import { roundCoordinate } from './explore-query';

export type Located =
  { status: 'found'; lat: number; lng: number } | { status: 'off' } | { status: 'notFound' };

/** Asks for permission if needed, then finds the phone, rounded to about 1 km. */
export async function locate(timeoutMs = 20_000): Promise<Located> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') return { status: 'off' };
  const phone = await Location.getProviderStatusAsync();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pos =
      (await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 })) ??
      (await Promise.race([
        Location.getCurrentPositionAsync({
          // Android without Google's Location Accuracy: only the high setting turns GPS on,
          // anything lower waits for ever. iOS never reports a network provider.
          accuracy:
            phone.networkAvailable === false ? Location.Accuracy.High : Location.Accuracy.Balanced,
          // Android: offer to change the phone's settings only when location is off. With it on,
          // Google would ask for Location Accuracy, which a rounded position doesn't need.
          mayShowUserSettingsDialog: !phone.locationServicesEnabled,
        }),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
        }),
      ]));
    if (!pos) return { status: 'notFound' };
    return {
      status: 'found',
      lat: roundCoordinate(pos.coords.latitude),
      lng: roundCoordinate(pos.coords.longitude),
    };
  } catch {
    return { status: phone.locationServicesEnabled ? 'notFound' : 'off' };
  } finally {
    clearTimeout(timer);
  }
}
