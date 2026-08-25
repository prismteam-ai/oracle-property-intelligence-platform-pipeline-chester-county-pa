/** Chester permit Parquet helpers — column names verified on published CID QmTqH6JYj… */

export type PermitSourceClass =
  | "smartGovUcc"
  | "countyGisWell"
  | "countyGisSewage"
  | "countyGisAct247"
  | "syntheticDemo"
  | "unknown";

export type PermitRowLike = {
  permit_number?: unknown;
  improvement_type?: unknown;
  improvement_status?: unknown;
  opened_date?: unknown;
  permit_issue_date?: unknown;
  description?: unknown;
  project_description?: unknown;
  source_system?: unknown;
  contractor_name?: unknown;
};

const ROOFING_RE = /\b(roof|reroof|roofing)\b/i;
const SMARTGOV_UCC_RE = /^[CR]-\d{2}-\d{4}$/i;
const SYNTHETIC_ID_RE = /^SYNTHETIC-CHESTER-/i;

export function classifyPermitSource(
  permitNumber: string,
  sourceSystem?: unknown,
): PermitSourceClass {
  const system = String(sourceSystem ?? "").trim().toLowerCase();
  if (system === "chester_synthetic_demo" || SYNTHETIC_ID_RE.test(permitNumber)) {
    return "syntheticDemo";
  }
  const pn = permitNumber.toLowerCase();
  if (pn.includes("energov_well") || pn.includes(":well")) return "countyGisWell";
  if (pn.includes("energov_sewage") || pn.includes("sewage")) return "countyGisSewage";
  if (pn.includes("act247") || pn.includes("act_247")) return "countyGisAct247";
  if (SMARTGOV_UCC_RE.test(permitNumber.trim())) return "smartGovUcc";
  return "unknown";
}

export function permitSourceClassLabel(sourceClass: PermitSourceClass): string {
  switch (sourceClass) {
    case "smartGovUcc":
      return "West Chester SmartGov UCC";
    case "countyGisWell":
      return "County GIS well";
    case "countyGisSewage":
      return "County GIS sewage";
    case "countyGisAct247":
      return "County GIS Act 247";
    case "syntheticDemo":
      return "Synthetic demo roofing";
    default:
      return "Unknown source";
  }
}

export function isRoofingClassified(row: PermitRowLike): boolean {
  const text = [
    row.improvement_type,
    row.description,
    row.project_description,
  ]
    .filter((v) => v != null && String(v).trim() !== "")
    .join(" ");
  return ROOFING_RE.test(text);
}

export function isPermitOpen(status: unknown): boolean {
  const s = String(status ?? "")
    .trim()
    .toLowerCase();
  return s !== "" && s !== "closed" && s !== "none";
}

export function permitStartDate(row: PermitRowLike): string | null {
  const opened = row.opened_date != null ? String(row.opened_date).trim() : "";
  const issued = row.permit_issue_date != null ? String(row.permit_issue_date).trim() : "";
  return opened || issued || null;
}

export function permitOpenDurationLabel(
  row: PermitRowLike,
  now = new Date(),
): string | null {
  if (!isPermitOpen(row.improvement_status)) return null;
  const start = permitStartDate(row);
  if (!start) return "open · date n/a";
  const opened = new Date(start);
  if (Number.isNaN(opened.getTime())) return "open · date n/a";
  const days = Math.floor((now.getTime() - opened.getTime()) / (24 * 3600 * 1000));
  if (days < 365) return `open · ${days}d`;
  const years = Math.floor(days / 365.25);
  return `open · ${years}y`;
}

/** SQL fragment: classify permit_number into source_class labels (real Chester). */
export const PERMIT_SOURCE_CLASS_SQL = `
  CASE
    WHEN lower(permit_number) LIKE '%energov_well%' OR lower(permit_number) LIKE '%:well%' THEN 'countyGisWell'
    WHEN lower(permit_number) LIKE '%sewage%' THEN 'countyGisSewage'
    WHEN lower(permit_number) LIKE '%act247%' OR lower(permit_number) LIKE '%act_247%' THEN 'countyGisAct247'
    WHEN regexp_matches(trim(permit_number), '^[CR]-[0-9]{2}-[0-9]{4}$', 'i') THEN 'smartGovUcc'
    ELSE 'unknown'
  END`;

/** SQL fragment: classify with synthetic demo source_system (chester-demo only). */
export const PERMIT_SOURCE_CLASS_DEMO_SQL = `
  CASE
    WHEN lower(coalesce(source_system, '')) = 'chester_synthetic_demo'
      OR lower(permit_number) LIKE 'synthetic-chester-%' THEN 'syntheticDemo'
    WHEN lower(permit_number) LIKE '%energov_well%' OR lower(permit_number) LIKE '%:well%' THEN 'countyGisWell'
    WHEN lower(permit_number) LIKE '%sewage%' THEN 'countyGisSewage'
    WHEN lower(permit_number) LIKE '%act247%' OR lower(permit_number) LIKE '%act_247%' THEN 'countyGisAct247'
    WHEN regexp_matches(trim(permit_number), '^[CR]-[0-9]{2}-[0-9]{4}$', 'i') THEN 'smartGovUcc'
    ELSE 'unknown'
  END`;

/** SQL fragment: roofing keyword match on type + descriptions. */
export const PERMIT_ROOFING_MATCH_SQL = `
  regexp_matches(
    lower(
      coalesce(improvement_type, '') || ' ' ||
      coalesce(description, '') || ' ' ||
      coalesce(project_description, '')
    ),
    'roof|reroof|roofing'
  )`;

export const PERMIT_OPEN_STATUS_SQL = `
  lower(trim(coalesce(improvement_status, ''))) NOT IN ('closed', 'none', '')`;

export const QUERY_PAGE_SIZE = 40;

export type QueryPageOptions = {
  limit?: number;
  offset?: number;
};

export type PermitListOptions = {
  /** Include contractor_name / source_system columns (chester-demo Parquet only). */
  includeDemoColumns?: boolean;
};

/**
 * Property Parquet shape.
 * - full: real Chester / Montgomery (parcel_identifier + address columns)
 * - demo-slim: chester-demo (request_identifier; no address/owner/sale columns)
 */
export type PropertyTableSchema = "full" | "demo-slim";

export type PropertySqlOptions = {
  propertySchema?: PropertyTableSchema;
};

function pageClause(options?: QueryPageOptions): string {
  const limit = options?.limit ?? QUERY_PAGE_SIZE;
  const offset = options?.offset ?? 0;
  return `LIMIT ${limit} OFFSET ${offset}`;
}

function permitListFilterClauses(filters: {
  openOnly: boolean;
  longOpenYears: number | null;
}): { openClause: string; longOpenClause: string } {
  const openClause = filters.openOnly ? `AND ${PERMIT_OPEN_STATUS_SQL}` : "";
  const longOpenClause =
    filters.longOpenYears != null
      ? `AND ${PERMIT_OPEN_STATUS_SQL}
         AND try_cast(coalesce(p.opened_date, p.permit_issue_date) AS DATE) IS NOT NULL
         AND date_diff(
           'year',
           try_cast(coalesce(p.opened_date, p.permit_issue_date) AS DATE),
           CURRENT_DATE
         ) >= ${filters.longOpenYears}`
      : "";
  return { openClause, longOpenClause };
}

/** Parcel projection for radius CTE — demo-slim aliases request_identifier. */
function radiusParcelSelectList(schema: PropertyTableSchema): string {
  if (schema === "demo-slim") {
    return `
        request_identifier AS parcel_identifier,
        CAST(NULL AS VARCHAR) AS address_street,
        CAST(NULL AS VARCHAR) AS address_city,
        CAST(NULL AS VARCHAR) AS address_zip,
        latitude,
        longitude,
        built_year,
        CAST(NULL AS VARCHAR) AS last_sale_date,
        CAST(NULL AS VARCHAR) AS owner_name,
        built_year_source`;
  }
  return `
        parcel_identifier,
        address_street,
        address_city,
        address_zip,
        latitude,
        longitude,
        built_year,
        last_sale_date,
        owner_name`;
}

export function buildRadiusParcelsCte(
  lat: number,
  lng: number,
  roofClause: string,
  options?: PropertySqlOptions,
): string {
  const schema = options?.propertySchema ?? "full";
  return `
    WITH radius_parcels AS (
      SELECT
        ${radiusParcelSelectList(schema)},
        (3958.7613 * 2 * ASIN(SQRT(
          POWER(SIN(RADIANS(latitude - ${lat}) / 2), 2) +
          COS(RADIANS(${lat})) * COS(RADIANS(latitude)) *
          POWER(SIN(RADIANS(longitude - ${lng}) / 2), 2)
        ))) AS miles
      FROM read_parquet({{properties}})
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL
    ),
    filtered_parcels AS (
      SELECT *
      FROM radius_parcels
      WHERE miles <= {{radius}}
      ${roofClause}
    )`;
}

export function buildParcelCountSql(
  lat: number,
  lng: number,
  radius: number,
  roofClause: string,
  options?: PropertySqlOptions,
): string {
  const cte = buildRadiusParcelsCte(lat, lng, roofClause, options).replace(
    "{{radius}}",
    String(radius),
  );
  return `${cte}
    SELECT count(*)::INTEGER AS total
    FROM filtered_parcels`;
}

export function buildPropertyQuerySql(
  lat: number,
  lng: number,
  radius: number,
  roofClause: string,
  withPermitJoin: boolean,
  page?: QueryPageOptions,
  options?: PropertySqlOptions,
): string {
  const cte = buildRadiusParcelsCte(lat, lng, roofClause, options).replace(
    "{{radius}}",
    String(radius),
  );
  const paging = pageClause(page);
  if (!withPermitJoin) {
    return `${cte}
    SELECT *
    FROM filtered_parcels
    ORDER BY miles
    ${paging}`;
  }
  return `${cte},
    permit_counts AS (
      SELECT
        p.parcel_identifier,
        count(*)::INTEGER AS permit_count,
        count(*) FILTER (WHERE ${PERMIT_ROOFING_MATCH_SQL})::INTEGER AS roofing_count
      FROM read_parquet({{permits}}) p
      INNER JOIN filtered_parcels fp ON p.parcel_identifier = fp.parcel_identifier
      GROUP BY p.parcel_identifier
    )
    SELECT
      fp.*,
      coalesce(pc.permit_count, 0) AS permit_count,
      coalesce(pc.roofing_count, 0) AS roofing_count
    FROM filtered_parcels fp
    LEFT JOIN permit_counts pc ON fp.parcel_identifier = pc.parcel_identifier
    ORDER BY fp.miles
    ${paging}`;
}

export function buildPermitStatsSql(
  lat: number,
  lng: number,
  radius: number,
  options?: PropertySqlOptions,
): string {
  const cte = buildRadiusParcelsCte(lat, lng, "", options).replace("{{radius}}", String(radius));
  return `${cte},
    permits_in_radius AS (
      SELECT p.*
      FROM read_parquet({{permits}}) p
      INNER JOIN filtered_parcels fp ON p.parcel_identifier = fp.parcel_identifier
    )
    SELECT
      count(*)::INTEGER AS total_in_radius,
      count(*) FILTER (WHERE ${PERMIT_ROOFING_MATCH_SQL})::INTEGER AS roofing_in_radius,
      count(*) FILTER (WHERE ${PERMIT_OPEN_STATUS_SQL})::INTEGER AS open_in_radius
    FROM permits_in_radius`;
}

export function buildPermitListCountSql(
  lat: number,
  lng: number,
  radius: number,
  filters: { openOnly: boolean; longOpenYears: number | null },
  options?: PropertySqlOptions,
): string {
  const cte = buildRadiusParcelsCte(lat, lng, "", options).replace("{{radius}}", String(radius));
  const { openClause, longOpenClause } = permitListFilterClauses(filters);
  return `${cte},
    permits_in_radius AS (
      SELECT p.permit_number
      FROM read_parquet({{permits}}) p
      INNER JOIN filtered_parcels fp ON p.parcel_identifier = fp.parcel_identifier
      WHERE 1 = 1
      ${openClause}
      ${longOpenClause}
    )
    SELECT count(*)::INTEGER AS total
    FROM permits_in_radius`;
}

export function buildPermitListSql(
  lat: number,
  lng: number,
  radius: number,
  filters: { openOnly: boolean; longOpenYears: number | null },
  page?: QueryPageOptions,
  options?: PermitListOptions & PropertySqlOptions,
): string {
  const cte = buildRadiusParcelsCte(lat, lng, "", options).replace("{{radius}}", String(radius));
  const { openClause, longOpenClause } = permitListFilterClauses(filters);
  const demo = Boolean(options?.includeDemoColumns);
  const sourceClassSql = demo ? PERMIT_SOURCE_CLASS_DEMO_SQL : PERMIT_SOURCE_CLASS_SQL;
  const demoSelect = demo
    ? `,
        p.source_system,
        p.contractor_name`
    : "";
  return `${cte},
    permits_in_radius AS (
      SELECT
        p.permit_number,
        p.parcel_identifier,
        p.improvement_type,
        p.improvement_status,
        p.opened_date,
        p.permit_issue_date,
        p.permit_close_date,
        p.completion_date,
        p.project_description,
        p.description,
        fp.address_street,
        fp.address_city,
        fp.miles${demoSelect},
        (${sourceClassSql}) AS source_class,
        (${PERMIT_ROOFING_MATCH_SQL}) AS is_roofing
      FROM read_parquet({{permits}}) p
      INNER JOIN filtered_parcels fp ON p.parcel_identifier = fp.parcel_identifier
      WHERE 1 = 1
      ${openClause}
      ${longOpenClause}
    )
    SELECT *
    FROM permits_in_radius
    ORDER BY miles, permit_number
    ${pageClause(page)}`;
}

/** Column names that must exist on a property Parquet for the given schema mode. */
export function requiredPropertyColumns(schema: PropertyTableSchema): readonly string[] {
  if (schema === "demo-slim") {
    return ["request_identifier", "latitude", "longitude", "built_year"] as const;
  }
  return [
    "parcel_identifier",
    "address_street",
    "address_city",
    "latitude",
    "longitude",
    "built_year",
  ] as const;
}

export function propertyTableSchemaForSlug(
  slug: string,
): PropertyTableSchema {
  return slug === "chester-demo" ? "demo-slim" : "full";
}
