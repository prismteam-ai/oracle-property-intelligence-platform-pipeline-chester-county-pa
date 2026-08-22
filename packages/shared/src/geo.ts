import proj4 from 'proj4';

/**
 * NAD83 / Pennsylvania South (US survey feet).
 *
 * Chester County publishes parcel `XCOORD`/`YCOORD` in this projection, not in lat/lon. Every
 * radius query in the product depends on getting this conversion right, so the definition is
 * spelled out here rather than pulled from a lookup service at runtime.
 */
export const EPSG_2272 =
  '+proj=lcc +lat_0=39.3333333333333 +lon_0=-77.75 +lat_1=40.9666666666667 ' +
  '+lat_2=39.9333333333333 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs';

export const EPSG_4326 = '+proj=longlat +datum=WGS84 +no_defs';

const toWgs84 = proj4(EPSG_2272, EPSG_4326);

export interface LatLon {
  latitude: number;
  longitude: number;
}

/** Chester County's approximate bounds in WGS84, used to reject conversions that went wrong. */
const CHESTER_BOUNDS = {
  minLat: 39.7,
  maxLat: 40.3,
  minLon: -76.2,
  maxLon: -75.3,
} as const;

/**
 * Convert Pennsylvania South State Plane feet to WGS84.
 *
 * Returns null rather than a wrong answer: a coordinate that lands outside Chester County's
 * envelope means the input was bad or in a different projection, and silently emitting it would
 * put a pin in the ocean and quietly corrupt every radius query that touches it.
 */
export function stateplaneToWgs84(x: number | null, y: number | null): LatLon | null {
  if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x === 0 && y === 0) return null;

  const [longitude, latitude] = toWgs84.forward([x, y]);
  if (longitude === undefined || latitude === undefined) return null;

  const withinCounty =
    latitude >= CHESTER_BOUNDS.minLat &&
    latitude <= CHESTER_BOUNDS.maxLat &&
    longitude >= CHESTER_BOUNDS.minLon &&
    longitude <= CHESTER_BOUNDS.maxLon;

  return withinCounty ? { latitude, longitude } : null;
}

const EARTH_RADIUS_MILES = 3958.7613;
const DEG_TO_RAD = Math.PI / 180;

/** Great-circle distance in miles between two WGS84 points. */
export function haversineMiles(a: LatLon, b: LatLon): number {
  const dLat = (b.latitude - a.latitude) * DEG_TO_RAD;
  const dLon = (b.longitude - a.longitude) * DEG_TO_RAD;
  const lat1 = a.latitude * DEG_TO_RAD;
  const lat2 = b.latitude * DEG_TO_RAD;

  const h = Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);

  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

/**
 * A bounding box that fully contains the given radius.
 *
 * The Elephant geo index offers bbox and polygon filters but no radius, so radius search is ours
 * to build. Doing the bbox first lets DuckDB prune with cheap `BETWEEN` comparisons before any
 * trigonometry runs, then haversine trims the corners of the box to a true circle.
 */
export function radiusBoundingBox(centre: LatLon, radiusMiles: number): BoundingBox {
  const latDelta = radiusMiles / 69.0;
  // Longitude degrees shrink toward the poles; clamp the cosine so we never divide by ~0.
  const lonDelta = radiusMiles / (69.0 * Math.max(0.01, Math.cos(centre.latitude * DEG_TO_RAD)));

  return {
    minLat: centre.latitude - latDelta,
    maxLat: centre.latitude + latDelta,
    minLon: centre.longitude - lonDelta,
    maxLon: centre.longitude + lonDelta,
  };
}
