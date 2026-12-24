/** The same limit as the server. Beyond it, or without a sure place, a person checks the repair. */
export const NEAR_METERS = 150;
export type PhotoPlace = { latitude: number; longitude: number; accuracy: number };

export function metersBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = Math.PI / 180, dLat = (b.latitude - a.latitude) * rad, dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}
/** Where the phone is now, or null when it does not say. */
export const whereAmI = () => new Promise<PhotoPlace | null>((resolve) => {
  if (!navigator.geolocation) { resolve(null); return; }
  navigator.geolocation.getCurrentPosition(({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }), () => resolve(null), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 });
});
