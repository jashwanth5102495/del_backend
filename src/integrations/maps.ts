import { env, featureFlags } from "../config/env";
import { logger } from "../config/logger";
import { estimateRoadDistanceKm, estimateDurationMinutes, type LatLng } from "../utils/geo";

export interface RouteEstimate {
  distanceKm: number;
  durationMinutes: number;
  polyline: string | null;
  source: "google" | "straight-line-estimate";
}

/**
 * Uses the Routes API when a key is configured. Without a key the platform
 * returns a clearly-labelled straight-line estimate rather than fabricating a
 * route, so ETA/tracking remain honest.
 */
export async function estimateRoute(origin: LatLng, destination: LatLng): Promise<RouteEstimate> {
  if (!featureFlags.maps) {
    const distanceKm = estimateRoadDistanceKm(origin, destination);
    return { distanceKm, durationMinutes: estimateDurationMinutes(distanceKm), polyline: null, source: "straight-line-estimate" };
  }

  try {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": env.GOOGLE_MAPS_API_KEY as string,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.latitude, longitude: origin.longitude } } },
        destination: { location: { latLng: { latitude: destination.latitude, longitude: destination.longitude } } },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
      }),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "Routes API failed; falling back to estimate");
      throw new Error("routes-api-failed");
    }
    const json = (await res.json()) as {
      routes?: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string } }[];
    };
    const route = json.routes?.[0];
    if (!route?.distanceMeters) throw new Error("no-route");
    return {
      distanceKm: Math.round(route.distanceMeters / 100) / 10,
      durationMinutes: Math.max(1, Math.round(parseInt(route.duration ?? "0", 10) / 60)),
      polyline: route.polyline?.encodedPolyline ?? null,
      source: "google",
    };
  } catch {
    const distanceKm = estimateRoadDistanceKm(origin, destination);
    return { distanceKm, durationMinutes: estimateDurationMinutes(distanceKm), polyline: null, source: "straight-line-estimate" };
  }
}

export async function reverseGeocode(point: LatLng): Promise<string | null> {
  if (!featureFlags.maps) return null;
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("latlng", `${point.latitude},${point.longitude}`);
    url.searchParams.set("key", env.GOOGLE_MAPS_API_KEY as string);
    const res = await fetch(url);
    const json = (await res.json()) as { results?: { formatted_address?: string }[] };
    return json.results?.[0]?.formatted_address ?? null;
  } catch {
    return null;
  }
}

export async function geocodeAddress(address: string): Promise<LatLng | null> {
  if (!featureFlags.maps) return null;
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("address", address);
    url.searchParams.set("key", env.GOOGLE_MAPS_API_KEY as string);
    const res = await fetch(url);
    const json = (await res.json()) as { results?: { geometry?: { location?: { lat: number; lng: number } } }[] };
    const location = json.results?.[0]?.geometry?.location;
    return location ? { latitude: location.lat, longitude: location.lng } : null;
  } catch {
    return null;
  }
}
