import { MAP_BBOX, type CountySlug } from "@/counties";

export const MAP_PAD = { left: 24, top: 40, width: 432, height: 248 };

/** Schematic county boundaries (lat/lng), clockwise from northwest. */
const CHESTER_OUTLINE = [
  { lat: 40.24, lng: -76.1 },
  { lat: 40.25, lng: -75.58 },
  { lat: 40.17, lng: -75.4 },
  { lat: 40.02, lng: -75.38 },
  { lat: 39.82, lng: -75.44 },
  { lat: 39.72, lng: -75.68 },
  { lat: 39.76, lng: -76.05 },
  { lat: 40.02, lng: -76.12 },
];

export const COUNTY_OUTLINE: Record<CountySlug, Array<{ lat: number; lng: number }>> = {
  chester: CHESTER_OUTLINE,
  "chester-demo": CHESTER_OUTLINE,
  montgomery: [
    { lat: 40.44, lng: -75.7 },
    { lat: 40.45, lng: -75.15 },
    { lat: 40.28, lng: -75.05 },
    { lat: 40.05, lng: -75.08 },
    { lat: 40.02, lng: -75.35 },
    { lat: 40.08, lng: -75.72 },
  ],
  delaware: [
    { lat: 40.07, lng: -75.54 },
    { lat: 40.08, lng: -75.27 },
    { lat: 39.92, lng: -75.25 },
    { lat: 39.82, lng: -75.32 },
    { lat: 39.83, lng: -75.55 },
  ],
  bucks: [
    { lat: 40.57, lng: -75.33 },
    { lat: 40.58, lng: -74.88 },
    { lat: 40.35, lng: -74.85 },
    { lat: 40.15, lng: -74.9 },
    { lat: 40.16, lng: -75.35 },
  ],
};

export function latLngToSvg(lat: number, lng: number, slug: CountySlug) {
  const bbox = MAP_BBOX[slug];
  const x = MAP_PAD.left + ((lng - bbox.minLng) / (bbox.maxLng - bbox.minLng)) * MAP_PAD.width;
  const y = MAP_PAD.top + ((bbox.maxLat - lat) / (bbox.maxLat - bbox.minLat)) * MAP_PAD.height;
  return { x, y };
}

export function svgToLatLng(x: number, y: number, slug: CountySlug) {
  const bbox = MAP_BBOX[slug];
  const lng = bbox.minLng + ((x - MAP_PAD.left) / MAP_PAD.width) * (bbox.maxLng - bbox.minLng);
  const lat = bbox.maxLat - ((y - MAP_PAD.top) / MAP_PAD.height) * (bbox.maxLat - bbox.minLat);
  return { lat, lng };
}

export function countyOutlinePath(slug: CountySlug): string {
  const points = COUNTY_OUTLINE[slug].map((p) => latLngToSvg(p.lat, p.lng, slug));
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  return `M ${first.x} ${first.y} ${rest.map((p) => `L ${p.x} ${p.y}`).join(" ")} Z`;
}

export const MAP_GRID_FRACTIONS = [0.25, 0.5, 0.75] as const;
