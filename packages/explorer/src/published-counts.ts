import {
  chesterConfig,
  chesterPermitClassNote,
  coverageRows,
  hasPermitTable,
  hasQueryTable,
  type CoverageRow,
  type CountySlug,
} from "@oracle-pi/config";
import { queryParquet } from "@/duckdb-client";
import {
  getResolvedPermitTableUrl,
  getResolvedQueryTableUrl,
} from "@/published-table-urls";

export const MUNICIPALITY_COUNT_SQL = `
  SELECT count(DISTINCT split_part(request_identifier, '-', 1)) AS n
  FROM read_parquet({{parquet}})
  WHERE request_identifier IS NOT NULL
`;

export type PropertyCountResult = {
  total: number;
  geocoded: number;
  /** Distinct GIS muni codes from UPI prefix; Chester only; null when column missing or query fails. */
  municipalities: number | null;
};

export type PermitCountResult = {
  total: number;
  distinct: number;
  smartGovUcc: number;
  countyGisWell: number;
  countyGisSewage: number;
  countyGisAct247: number;
  roofingClassified: number;
  /** Present on chester-demo only. */
  syntheticCount?: number;
  realCount?: number;
};

export type PublishedTableCounts = {
  property: PropertyCountResult | null;
  permits: PermitCountResult | null;
};

async function countScalar(url: string, sql: string): Promise<number> {
  const result = await queryParquet(url, sql);
  return Number(result.rows[0]?.n ?? 0);
}

/** Live four-way Chester permit split for UI copy. */
export function formatPermitClassNote(permit: PermitCountResult): string {
  return `${permit.smartGovUcc.toLocaleString("en-US")} West Chester SmartGov UCC; ${permit.countyGisWell.toLocaleString("en-US")} well; ${permit.countyGisSewage.toLocaleString("en-US")} sewage; ${permit.countyGisAct247.toLocaleString("en-US")} Act 247 planning`;
}

/** Live COUNT(*) on the published property Parquet. */
export async function fetchPropertyCounts(slug: CountySlug): Promise<PropertyCountResult | null> {
  const url = await getResolvedQueryTableUrl(slug);
  if (!url || !hasQueryTable(slug)) return null;
  const total = await countScalar(
    url,
    "SELECT count(*) AS n FROM read_parquet({{parquet}})",
  );
  const geocoded = await countScalar(
    url,
    `SELECT count(*) AS n FROM read_parquet({{parquet}})
     WHERE latitude IS NOT NULL AND longitude IS NOT NULL`,
  );
  let municipalities: number | null = null;
  if (slug === "chester" || slug === "chester-demo") {
    try {
      municipalities = await countScalar(url, MUNICIPALITY_COUNT_SQL);
    } catch {
      municipalities = null;
    }
  }
  return { total, geocoded, municipalities };
}

const PERMIT_PROVENANCE_SQL = `
  SELECT
    count(*) AS total,
    count(DISTINCT property_improvement_id) AS distinct_ids,
    sum(CASE WHEN improvement_type LIKE 'County health well /%' THEN 1 ELSE 0 END) AS county_gis_well,
    sum(CASE WHEN improvement_type LIKE 'County health sewage /%' THEN 1 ELSE 0 END) AS county_gis_sewage,
    sum(CASE WHEN improvement_type LIKE 'Act 247 %' THEN 1 ELSE 0 END) AS county_gis_act247,
    sum(
      CASE
        WHEN improvement_type LIKE 'County health well /%'
          OR improvement_type LIKE 'County health sewage /%'
          OR improvement_type LIKE 'Act 247 %'
        THEN 0
        ELSE 1
      END
    ) AS smart_gov_ucc,
    sum(
      CASE
        WHEN lower(coalesce(improvement_type, '')) LIKE '%roof%'
          OR lower(coalesce(improvement_type, '')) LIKE '%reroof%'
          OR lower(coalesce(description, '')) LIKE '%roof%'
          OR lower(coalesce(description, '')) LIKE '%reroof%'
        THEN 1
        ELSE 0
      END
    ) AS roofing_classified
  FROM read_parquet({{parquet}})
`;

/** Demo table: partition synthetic vs real provenance classes. */
const PERMIT_PROVENANCE_DEMO_SQL = `
  SELECT
    count(*) AS total,
    count(DISTINCT property_improvement_id) AS distinct_ids,
    sum(CASE WHEN lower(coalesce(source_system, '')) = 'chester_synthetic_demo' THEN 1 ELSE 0 END) AS synthetic_count,
    sum(CASE WHEN lower(coalesce(source_system, '')) != 'chester_synthetic_demo' THEN 1 ELSE 0 END) AS real_count,
    sum(
      CASE
        WHEN lower(coalesce(source_system, '')) = 'chester_synthetic_demo' THEN 0
        WHEN improvement_type LIKE 'County health well /%' THEN 1
        ELSE 0
      END
    ) AS county_gis_well,
    sum(
      CASE
        WHEN lower(coalesce(source_system, '')) = 'chester_synthetic_demo' THEN 0
        WHEN improvement_type LIKE 'County health sewage /%' THEN 1
        ELSE 0
      END
    ) AS county_gis_sewage,
    sum(
      CASE
        WHEN lower(coalesce(source_system, '')) = 'chester_synthetic_demo' THEN 0
        WHEN improvement_type LIKE 'Act 247 %' THEN 1
        ELSE 0
      END
    ) AS county_gis_act247,
    sum(
      CASE
        WHEN lower(coalesce(source_system, '')) = 'chester_synthetic_demo' THEN 0
        WHEN improvement_type LIKE 'County health well /%'
          OR improvement_type LIKE 'County health sewage /%'
          OR improvement_type LIKE 'Act 247 %'
        THEN 0
        ELSE 1
      END
    ) AS smart_gov_ucc,
    sum(
      CASE
        WHEN lower(coalesce(source_system, '')) = 'chester_synthetic_demo' THEN 1
        WHEN lower(coalesce(improvement_type, '')) LIKE '%roof%'
          OR lower(coalesce(improvement_type, '')) LIKE '%reroof%'
          OR lower(coalesce(description, '')) LIKE '%roof%'
          OR lower(coalesce(description, '')) LIKE '%reroof%'
        THEN 1
        ELSE 0
      END
    ) AS roofing_classified
  FROM read_parquet({{parquet}})
`;

/** Live counts on the published permit Parquet. */
export async function fetchPermitCounts(slug: CountySlug): Promise<PermitCountResult | null> {
  const url = await getResolvedPermitTableUrl(slug);
  if (!url || !hasPermitTable(slug)) return null;
  const sql = slug === "chester-demo" ? PERMIT_PROVENANCE_DEMO_SQL : PERMIT_PROVENANCE_SQL;
  const result = await queryParquet(url, sql);
  const row = result.rows[0] ?? {};
  const base: PermitCountResult = {
    total: Number(row.total ?? 0),
    distinct: Number(row.distinct_ids ?? 0),
    countyGisWell: Number(row.county_gis_well ?? 0),
    countyGisSewage: Number(row.county_gis_sewage ?? 0),
    countyGisAct247: Number(row.county_gis_act247 ?? 0),
    smartGovUcc: Number(row.smart_gov_ucc ?? 0),
    roofingClassified: Number(row.roofing_classified ?? 0),
  };
  if (slug === "chester-demo") {
    base.syntheticCount = Number(row.synthetic_count ?? 0);
    base.realCount = Number(row.real_count ?? 0);
  }
  return base;
}

/** Property + permit counts for a county slug. */
export async function fetchPublishedTableCounts(
  slug: CountySlug,
): Promise<PublishedTableCounts> {
  const [property, permits] = await Promise.all([
    fetchPropertyCounts(slug),
    fetchPermitCounts(slug),
  ]);
  return { property, permits };
}

function formatCount(n: number | null | undefined): string {
  if (n == null) return "…";
  return n.toLocaleString("en-US");
}

/** Coverage rows with live appraisal / permit tallies when counts are known. */
export function coverageRowsWithLiveCounts(
  slug: "chester" | "chester-demo" | "montgomery" | "other",
  counts: PublishedTableCounts | null,
  loading: boolean,
): CoverageRow[] {
  const base = coverageRows(slug);
  if (loading || !counts) {
    return base.map((row) => {
      if (
        row.source === "Appraisal" &&
        (slug === "chester" || slug === "chester-demo" || slug === "montgomery")
      ) {
        return { ...row, rows: loading ? "…" : row.rows };
      }
      if (
        row.source === "Permit records" &&
        (slug === "chester" || slug === "chester-demo")
      ) {
        return { ...row, rows: loading ? "…" : row.rows };
      }
      return row;
    });
  }

  return base.map((row) => {
    if (row.source === "Appraisal" && counts.property) {
      return {
        ...row,
        rows: formatCount(counts.property.total),
        note:
          slug === "montgomery"
            ? row.note
            : slug === "chester-demo"
              ? `${formatCount(counts.property.geocoded)} geocoded; built_year fills are synthetic_demo`
              : `${formatCount(counts.property.geocoded)} geocoded`,
      };
    }
    if (row.source === "Permit records" && counts.permits && (slug === "chester" || slug === "chester-demo")) {
      const p = counts.permits;
      if (slug === "chester-demo") {
        return {
          ...row,
          rows: formatCount(p.total),
          note: `${formatCount(p.realCount ?? p.total - (p.syntheticCount ?? 0))} real (${p.smartGovUcc.toLocaleString("en-US")} UCC; ${p.countyGisWell.toLocaleString("en-US")} well; ${p.countyGisSewage.toLocaleString("en-US")} sewage; ${p.countyGisAct247.toLocaleString("en-US")} Act 247) + ${formatCount(p.syntheticCount)} synthetic roofing`,
        };
      }
      return {
        ...row,
        rows: formatCount(p.total),
        note: `${p.smartGovUcc.toLocaleString("en-US")} West Chester SmartGov UCC; ${p.countyGisWell.toLocaleString("en-US")} well; ${p.countyGisSewage.toLocaleString("en-US")} sewage; ${p.countyGisAct247.toLocaleString("en-US")} Act 247 planning`,
      };
    }
    if (
      row.source === "Roofing-classified permits" &&
      counts.permits &&
      (slug === "chester" || slug === "chester-demo")
    ) {
      return {
        ...row,
        rows: String(counts.permits.roofingClassified),
        note:
          slug === "chester-demo"
            ? `${counts.permits.roofingClassified} roofing matches (synthetic demo roofing + any real keyword hits)`
            : `${counts.permits.roofingClassified} roof/roofing/reroof matches in the published table`,
      };
    }
    return row;
  });
}

/** Static honesty notes for dataset info (policy, not row tallies). */
export function chesterDatasetHonesty() {
  return {
    municipalitiesPublished:
      chesterConfig.ingest.municipalityCovered ??
      chesterConfig.ingest.publishedMunicipalities.length,
    municipalitiesTotal: chesterConfig.ingest.municipalityTotal ?? 73,
    builtYearAvailable: false,
    ownerSaleOmitted: true,
    sunbiz: "skipped" as const,
    sunbizReason: chesterConfig.sources.sunbiz.reason,
    permitProvenanceNote: chesterPermitClassNote(),
  };
}
