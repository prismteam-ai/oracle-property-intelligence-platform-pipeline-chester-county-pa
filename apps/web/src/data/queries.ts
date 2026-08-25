import { getDb } from './duckdb';

/**
 * The questions this platform exists to answer, expressed once.
 *
 * Every radius query prefilters with a bounding box before computing great-circle distance. The
 * bbox comparison is a cheap range scan DuckDB can use to skip whole row groups in the Parquet
 * file; the haversine term then trims the box's corners back to a true circle. Doing the
 * trigonometry first would force a full scan of 193,000 rows for every pan of the map.
 */

export interface LatLon {
  latitude: number;
  longitude: number;
}

/** Bounding box that fully contains a radius, mirroring the pipeline's own geo helper. */
function boundingBox(centre: LatLon, radiusMiles: number) {
  const latDelta = radiusMiles / 69.0;
  const lonDelta =
    radiusMiles / (69.0 * Math.max(0.01, Math.cos((centre.latitude * Math.PI) / 180)));

  return {
    minLat: centre.latitude - latDelta,
    maxLat: centre.latitude + latDelta,
    minLon: centre.longitude - lonDelta,
    maxLon: centre.longitude + lonDelta,
  };
}

function radiusPredicate(centre: LatLon, radiusMiles: number, alias = ''): string {
  const box = boundingBox(centre, radiusMiles);
  const p = alias === '' ? '' : `${alias}.`;

  return `
    ${p}latitude BETWEEN ${box.minLat} AND ${box.maxLat}
    AND ${p}longitude BETWEEN ${box.minLon} AND ${box.maxLon}
    AND 3958.7613 * 2 * asin(sqrt(
          pow(sin(radians(${p}latitude - ${centre.latitude}) / 2), 2)
        + cos(radians(${centre.latitude})) * cos(radians(${p}latitude))
        * pow(sin(radians(${p}longitude - ${centre.longitude}) / 2), 2)
    )) <= ${radiusMiles}
  `;
}

export interface DatasetSummary {
  properties: number;
  geocoded: number;
  permits: number;
  openPermits: number;
  sourcedPermits: number;
  generatedPermits: number;
  outOfAreaOwners: number;
  withPermits: number;
  generatedRoofAges: number;
  businesses: number;
  businessesOnAParcel: number;
  parcelsWithBusiness: number;
}

export async function getDatasetSummary(): Promise<DatasetSummary> {
  const db = await getDb();

  const [properties] = await db.query<{
    properties: number;
    geocoded: number;
    out_of_area: number;
    with_permits: number;
    generated_roof_ages: number;
    with_business: number;
  }>(`
    SELECT count(*) AS properties,
           count(latitude) AS geocoded,
           count(*) FILTER (WHERE owner_is_out_of_area) AS out_of_area,
           count(*) FILTER (WHERE has_permits) AS with_permits,
           count(*) FILTER (WHERE roof_age_basis = 'synthetic') AS generated_roof_ages,
           count(*) FILTER (WHERE has_sunbiz_tenant) AS with_business
    FROM properties;
  `);

  const [permits] = await db.query<{
    permits: number;
    open_permits: number;
    sourced: number;
    generated: number;
  }>(`
    SELECT count(*) AS permits,
           count(*) FILTER (WHERE permit_close_date IS NULL) AS open_permits,
           count(*) FILTER (WHERE provenance_tier = 'authoritative') AS sourced,
           count(*) FILTER (WHERE provenance_tier = 'synthetic') AS generated
    FROM permits;
  `);

  const [businesses] = await db.query<{ businesses: number; placed: number }>(`
    SELECT count(*) AS businesses,
           count(*) FILTER (WHERE parcel_identifier IS NOT NULL) AS placed
    FROM businesses;
  `);

  return {
    properties: properties?.properties ?? 0,
    geocoded: properties?.geocoded ?? 0,
    outOfAreaOwners: properties?.out_of_area ?? 0,
    withPermits: properties?.with_permits ?? 0,
    generatedRoofAges: properties?.generated_roof_ages ?? 0,
    permits: permits?.permits ?? 0,
    openPermits: permits?.open_permits ?? 0,
    sourcedPermits: permits?.sourced ?? 0,
    generatedPermits: permits?.generated ?? 0,
    businesses: businesses?.businesses ?? 0,
    businessesOnAParcel: businesses?.placed ?? 0,
    parcelsWithBusiness: properties?.with_business ?? 0,
  };
}

export interface AgedRoofProperty {
  parcel_identifier: string;
  address_street: string | null;
  owner_name: string | null;
  latitude: number;
  longitude: number;
  roof_age_years: number;
  roof_age_basis: string;
  assessed_value: number | null;
  last_sale_date: string | null;
  owner_is_out_of_area: boolean | null;
  distance_miles: number;
}

/** Properties within a radius whose roof exceeds an age threshold. */
export async function findAgedRoofs(
  centre: LatLon,
  radiusMiles: number,
  minRoofAge: number,
  limit = 250,
): Promise<AgedRoofProperty[]> {
  const db = await getDb();

  return db.query<AgedRoofProperty>(`
    SELECT parcel_identifier, address_street, owner_name, latitude, longitude,
           roof_age_years, roof_age_basis, assessed_value, last_sale_date, owner_is_out_of_area,
           round(3958.7613 * 2 * asin(sqrt(
               pow(sin(radians(latitude - ${centre.latitude}) / 2), 2)
             + cos(radians(${centre.latitude})) * cos(radians(latitude))
             * pow(sin(radians(longitude - ${centre.longitude}) / 2), 2)
           )), 2) AS distance_miles
    FROM properties
    WHERE roof_age_years > ${minRoofAge}
      AND ${radiusPredicate(centre, radiusMiles)}
    ORDER BY roof_age_years DESC, distance_miles ASC
    LIMIT ${limit};
  `);
}

export interface OpenPermitLead {
  parcel_identifier: string;
  address_street: string | null;
  owner_name: string | null;
  latitude: number | null;
  longitude: number | null;
  permit_number: string | null;
  improvement_type: string | null;
  improvement_status: string | null;
  opened_date: string | null;
  days_open: number | null;
  years_open: number | null;
  contractor_name: string | null;
  contractor_bbb_rating: string | null;
  contractor_bbb_score: number | null;
  provenance_tier: string;
  is_roofing: boolean;
}

/**
 * Open permits within a radius, longest-open first.
 *
 * `onlyRoofing` exists because the two populations answer different questions: roofing permits
 * are the lead list, while the county's own well and septic permits are the sourced evidence that
 * the permit model works against real records.
 */
export async function findOpenPermits(
  centre: LatLon,
  radiusMiles: number,
  options: { onlyRoofing?: boolean; minYearsOpen?: number; limit?: number } = {},
): Promise<OpenPermitLead[]> {
  const db = await getDb();
  const { onlyRoofing = true, minYearsOpen = 0, limit = 250 } = options;

  return db.query<OpenPermitLead>(`
    SELECT p.parcel_identifier, p.address_street, p.owner_name, p.latitude, p.longitude,
           m.permit_number, m.improvement_type, m.improvement_status, m.opened_date,
           m.days_open, round(m.days_open / 365.0, 1) AS years_open,
           m.contractor_name, m.contractor_bbb_rating, m.contractor_bbb_score,
           m.provenance_tier, m.is_roofing
    FROM permits AS m
    JOIN properties AS p USING (parcel_identifier)
    WHERE m.permit_close_date IS NULL
      AND m.days_open >= ${Math.round(minYearsOpen * 365)}
      ${onlyRoofing ? 'AND m.is_roofing' : ''}
      AND ${radiusPredicate(centre, radiusMiles, 'p')}
    ORDER BY m.days_open DESC
    LIMIT ${limit};
  `);
}

export interface SourceBreakdown {
  source_system: string;
  provenance_tier: string;
  records: number;
  earliest: string | null;
  latest: string | null;
}

/**
 * Record counts per upstream source, split by how much each can be trusted.
 *
 * Counts rows *touched*, not rows owned, and the two differ for one source. The construction layer
 * updates parcels rather than inserting, so its 7,102 are also counted under the parcel source —
 * summing this column would double-count them. The alternative was to leave the source out, which
 * is what the tab did before and which under-reported the dataset by more.
 */
export async function getSourceBreakdown(): Promise<SourceBreakdown[]> {
  const db = await getDb();

  return db.query<SourceBreakdown>(`
    SELECT source_system, provenance_tier, count(*) AS records,
           min(source_fetched_at) AS earliest, max(source_fetched_at) AS latest
    FROM properties GROUP BY 1, 2
    UNION ALL
    SELECT source_system, provenance_tier, count(*) AS records,
           min(source_fetched_at) AS earliest, max(source_fetched_at) AS latest
    FROM permits GROUP BY 1, 2
    UNION ALL
    SELECT source_system, provenance_tier, count(*) AS records,
           min(source_fetched_at) AS earliest, max(source_fetched_at) AS latest
    FROM businesses GROUP BY 1, 2
    UNION ALL
    -- The construction layer creates no rows of its own: it sets built_year, roof_age_years and
    -- roof_age_basis on parcel rows, which carry the parcel source's name. So it can never appear
    -- in a GROUP BY source_system, and the tab under-reported the dataset by omitting it entirely.
    -- Selected by what identifies its contribution instead, mirroring how the run ledger already
    -- attributes these 7,102 rows.
    SELECT 'chesco_residential_construction' AS source_system, 'authoritative' AS provenance_tier,
           count(*) AS records,
           min(source_fetched_at) AS earliest, max(source_fetched_at) AS latest
    FROM properties WHERE roof_age_basis = 'construction_year_proxy'
    ORDER BY records DESC;
  `);
}

/** Run an arbitrary read-only statement from the query console. */
export async function runUserQuery(sql: string, limit = 200): Promise<Record<string, unknown>[]> {
  const trimmed = sql.trim().replace(/;\s*$/, '');

  // Single read-only statement only. DuckDB-WASM here reads remote Parquet and has no writable
  // catalog, but refusing anything that is not a SELECT or CTE keeps the surface honest and the
  // error message clear rather than obscure.
  if (!/^(select|with)\b/i.test(trimmed)) {
    throw new Error('Only SELECT and WITH statements are permitted.');
  }
  if (/;/.test(trimmed)) {
    throw new Error('Only one statement at a time.');
  }

  const db = await getDb();
  return db.query(`SELECT * FROM (${trimmed}) AS user_query LIMIT ${limit};`);
}
