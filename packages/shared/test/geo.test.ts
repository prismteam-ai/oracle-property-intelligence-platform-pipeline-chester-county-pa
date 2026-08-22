import { describe, expect, it } from 'vitest';

import { haversineMiles, radiusBoundingBox, stateplaneToWgs84 } from '../src/geo';

const WEST_CHESTER = { latitude: 39.9601, longitude: -75.6055 };

describe('stateplaneToWgs84', () => {
  it('reprojects a known Chester County parcel to the coordinates the county server returns', () => {
    // Ground truth for UPI 50-1-56: XCOORD 2524854.75, YCOORD 241608.578125, whose polygon
    // requested with outSR=4326 has its centroid at -75.76447, 39.97964. The stored XY is the
    // parcel's label point rather than its true centroid, so they agree to roughly 25 metres —
    // three decimal places of a degree, which is the tolerance asserted here.
    const result = stateplaneToWgs84(2524854.75, 241608.578125);

    expect(result).not.toBeNull();
    expect(result?.latitude).toBeCloseTo(39.9796, 3);
    expect(result?.longitude).toBeCloseTo(-75.7645, 3);
  });

  it('rejects coordinates that fall outside the county envelope', () => {
    // A wrong projection puts pins in the Atlantic. Returning null keeps them out of the map
    // and out of every radius query rather than corrupting results silently.
    expect(stateplaneToWgs84(0, 0)).toBeNull();
    expect(stateplaneToWgs84(1_000_000, 9_000_000)).toBeNull();
  });

  it('returns null for missing or non-finite input', () => {
    expect(stateplaneToWgs84(null, 241608)).toBeNull();
    expect(stateplaneToWgs84(2524854, null)).toBeNull();
    expect(stateplaneToWgs84(Number.NaN, 241608)).toBeNull();
  });
});

describe('haversineMiles', () => {
  it('returns zero for a point against itself', () => {
    expect(haversineMiles(WEST_CHESTER, WEST_CHESTER)).toBeCloseTo(0, 6);
  });

  it('measures a known separation', () => {
    // West Chester to Downingtown is roughly 9 miles.
    const downingtown = { latitude: 40.0068, longitude: -75.7032 };
    expect(haversineMiles(WEST_CHESTER, downingtown)).toBeGreaterThan(5);
    expect(haversineMiles(WEST_CHESTER, downingtown)).toBeLessThan(9);
  });

  it('is symmetric', () => {
    const other = { latitude: 40.0379, longitude: -75.6199 };
    expect(haversineMiles(WEST_CHESTER, other)).toBeCloseTo(haversineMiles(other, WEST_CHESTER), 9);
  });
});

describe('radiusBoundingBox', () => {
  it('fully contains the requested radius', () => {
    const radius = 5;
    const box = radiusBoundingBox(WEST_CHESTER, radius);

    // Every corner must sit at least `radius` away, or the bbox prefilter would discard
    // properties that a true circular search should return.
    const corners = [
      { latitude: box.minLat, longitude: box.minLon },
      { latitude: box.minLat, longitude: box.maxLon },
      { latitude: box.maxLat, longitude: box.minLon },
      { latitude: box.maxLat, longitude: box.maxLon },
    ];

    for (const corner of corners) {
      expect(haversineMiles(WEST_CHESTER, corner)).toBeGreaterThanOrEqual(radius);
    }
  });

  it('widens longitude relative to latitude at this latitude', () => {
    const box = radiusBoundingBox(WEST_CHESTER, 5);
    expect(box.maxLon - box.minLon).toBeGreaterThan(box.maxLat - box.minLat);
  });
});
