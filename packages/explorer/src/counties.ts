import {
  chesterConfig,
  chesterDemoConfig,
  geographySlug as configGeographySlug,
  montgomeryConfig,
  type CountySlug as ConfigSlug,
} from "@oracle-pi/config";

export type CountySlug = ConfigSlug;

export type CountyRole = "primary" | "fallback";

export type CountyJob = "primary" | "demo" | "roof-age" | "documented-fallback";

/** Dataset kind for Query / MCP / Data Source branching. */
export type DatasetKind = "chester-real" | "chester-demo" | "montgomery" | "fallback";

export type CountyProfile = {
  slug: CountySlug;
  /** Short header / picker title, e.g. "Chester (demo data)". */
  shortLabel: string;
  /** Longer subtitle with geography + FIPS. */
  label: string;
  fips: string;
  role: CountyRole;
  job: CountyJob;
  datasetKind: DatasetKind;
  mcpKey: string;
};

const demo: CountyProfile = {
  slug: "chester-demo",
  shortLabel: "Chester (demo data)",
  label: `${chesterDemoConfig.geographyDisplayName}, ${chesterDemoConfig.stateCode} · FIPS ${chesterDemoConfig.fips}`,
  fips: chesterDemoConfig.fips,
  role: "primary",
  job: "demo",
  datasetKind: "chester-demo",
  mcpKey: chesterDemoConfig.mcp.countyKey,
};

const real: CountyProfile = {
  slug: "chester",
  shortLabel: "Chester (real)",
  label: `${chesterConfig.displayName}, ${chesterConfig.stateCode} · FIPS ${chesterConfig.fips}`,
  fips: chesterConfig.fips,
  role: "primary",
  job: "primary",
  datasetKind: "chester-real",
  mcpKey: chesterConfig.mcp.countyKey,
};

const fallbacks: CountyProfile[] = chesterConfig.fallbackOrder.map((c) => ({
  slug: c.slug as CountySlug,
  shortLabel: `${c.displayName.replace(/ County$/, "")} County, ${c.stateCode}`,
  label: `${c.displayName}, ${c.stateCode} · FIPS ${c.fips}`,
  fips: c.fips,
  role: "fallback" as const,
  job: (c.slug === "montgomery" ? "roof-age" : "documented-fallback") as CountyJob,
  datasetKind: (c.slug === "montgomery" ? "montgomery" : "fallback") as DatasetKind,
  mcpKey: c.slug,
}));

/** Order: real Chester primary, demo variant, then neighbors. */
export const COUNTY_PROFILES: CountyProfile[] = [real, demo, ...fallbacks];

export function getCountyProfile(slug: CountySlug): CountyProfile {
  return COUNTY_PROFILES.find((c) => c.slug === slug) ?? real;
}

export function geographySlug(
  slug: CountySlug,
): "chester" | "montgomery" | "delaware" | "bucks" {
  return configGeographySlug(slug);
}

export type MuniCenter = {
  name: string;
  label: string;
  lat: number;
  lng: number;
  published: boolean;
};

const chesterMunis: MuniCenter[] = chesterConfig.ingest.publishedMunicipalities.map((m) => ({
  name: m.name,
  label: "label" in m && typeof m.label === "string" ? m.label : m.name,
  lat: "lat" in m && typeof m.lat === "number" ? m.lat : chesterConfig.demo.center.latitude,
  lng: "lng" in m && typeof m.lng === "number" ? m.lng : chesterConfig.demo.center.longitude,
  published: true,
}));

export const MUNI_CATALOG: Record<CountySlug, MuniCenter[]> = {
  chester: chesterMunis,
  "chester-demo": chesterMunis,
  montgomery: montgomeryConfig.ingest.publishedMunicipalities.map((m) => ({
    name: m.name,
    label: m.label,
    lat: m.lat,
    lng: m.lng,
    published: true,
  })),
  delaware: [
    { name: "Media", label: "Media, PA", lat: 39.9168, lng: -75.3877, published: false },
  ],
  bucks: [
    { name: "Doylestown", label: "Doylestown, PA", lat: 40.3101, lng: -75.1299, published: false },
  ],
};

export const MAP_BBOX: Record<
  CountySlug,
  { minLat: number; maxLat: number; minLng: number; maxLng: number }
> = {
  chester: { minLat: 39.72, maxLat: 40.25, minLng: -76.12, maxLng: -75.38 },
  "chester-demo": { minLat: 39.72, maxLat: 40.25, minLng: -76.12, maxLng: -75.38 },
  montgomery: { minLat: 40.02, maxLat: 40.45, minLng: -75.72, maxLng: -75.05 },
  delaware: { minLat: 39.82, maxLat: 40.08, minLng: -75.55, maxLng: -75.25 },
  bucks: { minLat: 40.15, maxLat: 40.58, minLng: -75.35, maxLng: -74.85 },
};
