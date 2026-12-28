export interface LatLng {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_M = 6371008.8;
const RAD = Math.PI / 180;

export function isValidCoordinate(p: LatLng | null | undefined): p is LatLng {
  return (
    p != null &&
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180
  );
}

/** Signed longitude difference in degrees, taking the short way over the antimeridian. */
function deltaLongitude(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

function wrapLongitude(lng: number): number {
  return lng > 180 ? lng - 360 : lng < -180 ? lng + 360 : lng;
}

export function distance(a: LatLng, b: LatLng): number {
  const dLat = (b.latitude - a.latitude) * RAD;
  const dLng = deltaLongitude(a.longitude, b.longitude) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * RAD) * Math.cos(b.latitude * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b: degrees clockwise from north, in [0, 360). */
export function bearing(a: LatLng, b: LatLng): number {
  const lat1 = a.latitude * RAD;
  const lat2 = b.latitude * RAD;
  const dLng = deltaLongitude(a.longitude, b.longitude) * RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return normalizeAngle(Math.atan2(y, x) / RAD);
}

export function normalizeAngle(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

/** Shortest signed turn between two headings, in [-180, 180). */
export function angleDelta(from: number, to: number): number {
  return normalizeAngle(to - from + 180) - 180;
}

/** Linear interpolation. Accurate for the short hops between two GPS fixes. */
export function interpolate(a: LatLng, b: LatLng, t: number): LatLng {
  return {
    latitude: a.latitude + (b.latitude - a.latitude) * t,
    longitude: wrapLongitude(a.longitude + deltaLongitude(a.longitude, b.longitude) * t),
  };
}

/** How far along segment a-b (0..1) the point nearest to p is. */
export function projectOnSegment(p: LatLng, a: LatLng, b: LatLng): number {
  const k = Math.cos(p.latitude * RAD);
  const bx = deltaLongitude(a.longitude, b.longitude) * k;
  const by = b.latitude - a.latitude;
  const px = deltaLongitude(a.longitude, p.longitude) * k;
  const py = p.latitude - a.latitude;
  const lengthSquared = bx * bx + by * by;
  if (lengthSquared === 0) return 0;
  return Math.max(0, Math.min(1, (px * bx + py * by) / lengthSquared));
}
