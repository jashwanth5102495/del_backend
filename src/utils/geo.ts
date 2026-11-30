const EARTH_RADIUS_KM = 6371;

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Great-circle distance in kilometres. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Bearing in degrees (0 = north) from a to b. */
export function bearing(a: LatLng, b: LatLng): number {
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const dLon = toRadians(b.longitude - a.longitude);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/**
 * Road distance estimated from straight-line distance. A real routing provider
 * replaces this when GOOGLE_MAPS_API_KEY is configured; the returned value is
 * always labelled as an estimate in API responses.
 */
export function estimateRoadDistanceKm(a: LatLng, b: LatLng, detourFactor = 1.3): number {
  return Math.round(haversineKm(a, b) * detourFactor * 10) / 10;
}

export function estimateDurationMinutes(distanceKm: number, averageSpeedKph = 32): number {
  if (distanceKm <= 0) return 0;
  return Math.max(5, Math.round((distanceKm / averageSpeedKph) * 60));
}

/**
 * ETA from the driver's last known position at an average urban speed.
 * Returns null when there is no usable position or destination.
 */
export function estimateEtaMinutes(
  driver: LatLng | null,
  destination: LatLng | null,
  averageSpeedKph = 28,
): { distanceKm: number; etaMinutes: number } | null {
  if (!driver || !destination) return null;
  const distanceKm = estimateRoadDistanceKm(driver, destination, 1.25);
  return { distanceKm, etaMinutes: Math.max(1, Math.round((distanceKm / averageSpeedKph) * 60)) };
}

export function isValidCoordinate(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180 &&
    !(latitude === 0 && longitude === 0)
  );
}
