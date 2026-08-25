import {
  chesterConfig,
  chesterDemoConfig,
  getPermitTableUrl,
  getQueryTableUrl,
  hasPermitTable,
  hasQueryTable,
  montgomeryConfig,
  type CountySlug,
} from "@oracle-pi/config";
import { queryParquet } from "@/duckdb-client";
import {
  buildPropertyQuerySql,
  propertyTableSchemaForSlug,
} from "@/permit-query";
import {
  chesterDatasetHonesty,
  fetchPermitCounts,
  fetchPropertyCounts,
} from "@/published-counts";
import { resolveCountyTableUrls } from "@/published-table-urls";

export type McpRunnerError = {
  ok: false;
  tool: string;
  status: "unpublished" | "unsupported";
  reason: string;
};

export type McpRunnerSuccess = {
  ok: true;
  tool: string;
  county: string;
  result: unknown;
};

export type McpRunnerResult = McpRunnerError | McpRunnerSuccess;

const EXPLORER_PUBLISHED_COUNTIES = ["chester", "chester-demo", "montgomery"] as const;

function haversineRadiusSql(
  lat: number,
  lng: number,
  radiusMiles: number,
  limit: number,
  county: CountySlug,
): string {
  return buildPropertyQuerySql(
    lat,
    lng,
    radiusMiles,
    "",
    false,
    { limit, offset: 0 },
    { propertySchema: propertyTableSchemaForSlug(county) },
  ).replaceAll("{{properties}}", "{{parquet}}");
}

function demoForCounty(county: CountySlug) {
  if (county === "montgomery") return montgomeryConfig.demo;
  if (county === "chester-demo") return chesterDemoConfig.demo;
  return chesterConfig.demo;
}

export async function runListPublishedCounties(): Promise<McpRunnerResult> {
  return {
    ok: true,
    tool: "listPublishedCounties",
    county: "*",
    result: {
      counties: EXPLORER_PUBLISHED_COUNTIES.map((slug) => ({
        slug,
        propertyQueryTable: hasQueryTable(slug),
        permitQueryTable: hasPermitTable(slug),
        note:
          slug === "montgomery"
            ? "Roof-age neighbor (PASDA YEAR_BUILT). Use county: \"montgomery\" when Chester (real) cannot score roof age. Permits unpublished."
            : slug === "chester-demo"
              ? "Labeled synthetic demo (roof age, open roofing permits, contractor/BBB). Use county: \"chester-demo\"."
              : "Primary Chester county (real published records). Roof age is not on this table — use montgomery.",
      })),
      note: "Explorer-served counties. Canonical Elephant catalog may differ.",
    },
  };
}

export async function runGetOracleDatasetInfo(county: CountySlug): Promise<McpRunnerResult> {
  if (!hasQueryTable(county)) {
    return {
      ok: false,
      tool: "getOracleDatasetInfo",
      status: "unpublished",
      reason: `No published query table for county "${county}" in this explorer.`,
    };
  }

  const property = await fetchPropertyCounts(county);
  const permits =
    county === "chester" || county === "chester-demo"
      ? await fetchPermitCounts(county)
      : null;
  const honesty =
    county === "chester"
      ? chesterDatasetHonesty()
      : county === "chester-demo"
        ? {
            municipalitiesPublished: chesterDemoConfig.ingest.municipalityCovered,
            municipalitiesTotal: chesterDemoConfig.ingest.municipalityTotal,
            builtYearAvailable: true,
            builtYearSynthetic: true,
            ownerSaleOmitted: true,
            sunbiz: "skipped" as const,
            sunbizReason: chesterDemoConfig.sources.sunbiz.reason,
            labeling: chesterDemoConfig.labeling,
          }
        : null;
  const tableUrls = await resolveCountyTableUrls(county);

  return {
    ok: true,
    tool: "getOracleDatasetInfo",
    county,
    result: {
      county,
      propertyQueryTableUrl: tableUrls.query?.url ?? getQueryTableUrl(county),
      permitQueryTableUrl: tableUrls.permit?.url ?? getPermitTableUrl(county),
      propertyQueryTableMode: tableUrls.query?.mode ?? null,
      propertyQueryTableCid: tableUrls.query?.cid ?? null,
      permitQueryTableMode: tableUrls.permit?.mode ?? null,
      permitQueryTableCid: tableUrls.permit?.cid ?? null,
      counts: {
        properties: property?.total ?? null,
        geocoded: property?.geocoded ?? null,
        permits: permits?.total ?? null,
        permitDistinct: permits?.distinct ?? null,
        permitSynthetic: permits?.syntheticCount ?? null,
        permitReal: permits?.realCount ?? null,
      },
      honesty: honesty ?? {
        municipalitiesPublished: montgomeryConfig.ingest.municipalityCovered,
        municipalitiesTotal: montgomeryConfig.ingest.municipalityTotal,
        builtYearAvailable:
          montgomeryConfig.sources.appraisal.fieldLimitations.built_year.available,
        ownerSaleOmitted: false,
        sunbiz: "skipped",
        sunbizReason: "state != FL",
      },
      permitProvenance: permits
        ? {
            smartGovUcc: permits.smartGovUcc,
            countyGisWell: permits.countyGisWell,
            countyGisSewage: permits.countyGisSewage,
            countyGisAct247: permits.countyGisAct247,
            roofingClassified: permits.roofingClassified,
            syntheticCount: permits.syntheticCount ?? null,
            realCount: permits.realCount ?? null,
          }
        : null,
      source: "duckdb-wasm over published Parquet (same files as Query)",
    },
  };
}

export async function runFindPropertiesInArea(county: CountySlug): Promise<McpRunnerResult> {
  const tableUrls = await resolveCountyTableUrls(county);
  const url = tableUrls.query?.url ?? getQueryTableUrl(county);
  if (!url || !hasQueryTable(county)) {
    return {
      ok: false,
      tool: "findPropertiesInArea",
      status: "unpublished",
      reason: `No published property table for county "${county}".`,
    };
  }

  const demo = demoForCounty(county);
  const lat = demo.center.latitude;
  const lng = demo.center.longitude;
  const radiusMiles = demo.radiusMiles;

  const result = await queryParquet(
    url,
    haversineRadiusSql(lat, lng, radiusMiles, 40, county),
  );

  return {
    ok: true,
    tool: "findPropertiesInArea",
    county,
    result: {
      center: demo.center.name,
      latitude: lat,
      longitude: lng,
      radiusMiles,
      rowCount: result.rows.length,
      truncated: result.rows.length >= 40,
      rows: result.rows,
      note:
        county === "chester-demo"
          ? chesterDemoConfig.labeling.roofAgeDisclaimer
          : undefined,
    },
  };
}

export async function runQueryPermits(county: CountySlug): Promise<McpRunnerResult> {
  if (!hasPermitTable(county)) {
    return {
      ok: false,
      tool: "queryPermits",
      status: "unpublished",
      reason:
        county === "montgomery"
          ? "Montgomery permit Parquet is not published in this deployment."
          : `No published permit table for county "${county}".`,
    };
  }

  const tableUrls = await resolveCountyTableUrls(county);
  const url = tableUrls.permit?.url ?? getPermitTableUrl(county);
  if (!url) {
    return {
      ok: false,
      tool: "queryPermits",
      status: "unpublished",
      reason: "Permit table URL is not configured.",
    };
  }

  const counts = await fetchPermitCounts(county);
  const sampleCols =
    county === "chester-demo"
      ? `permit_number, parcel_identifier, improvement_type, improvement_status, source_system, contractor_name, permit_issue_date`
      : `*`;
  const sample = await queryParquet(
    url,
    `SELECT ${sampleCols}
     FROM read_parquet({{parquet}})
     ORDER BY permit_issue_date DESC NULLS LAST
     LIMIT 5`,
  );

  return {
    ok: true,
    tool: "queryPermits",
    county,
    result: {
      count: counts?.total ?? 0,
      distinct: counts?.distinct ?? 0,
      provenance: counts
        ? {
            smartGovUcc: counts.smartGovUcc,
            countyGisWell: counts.countyGisWell,
            countyGisSewage: counts.countyGisSewage,
            countyGisAct247: counts.countyGisAct247,
            syntheticCount: counts.syntheticCount ?? null,
            realCount: counts.realCount ?? null,
          }
        : null,
      roofingClassified: counts?.roofingClassified ?? 0,
      sampleRows: sample.rows,
      note:
        county === "chester-demo"
          ? `Demo table partitions ${counts?.realCount ?? 2630} real (source_system != chester_synthetic_demo) from ${counts?.syntheticCount ?? 500} synthetic roofing. ${chesterDemoConfig.labeling.uiBadge}`
          : "2,477 county GIS rows are health/planning, not roofing UCC. Do not treat the full table as roofing permits.",
    },
  };
}

export async function runQueryPlaces(): Promise<McpRunnerResult> {
  return {
    ok: false,
    tool: "queryPlaces",
    status: "unpublished",
    reason: "Overture places are unpublished for Chester and Montgomery in this deployment.",
  };
}

export const RUNNABLE_MCP_TOOLS = new Set([
  "getOracleDatasetInfo",
  "findPropertiesInArea",
  "queryPermits",
  "listPublishedCounties",
]);

export const UNPUBLISHED_MCP_TOOLS = new Set(["queryPlaces"]);

export async function runMcpTool(tool: string, county: CountySlug): Promise<McpRunnerResult> {
  switch (tool) {
    case "listPublishedCounties":
      return runListPublishedCounties();
    case "getOracleDatasetInfo":
      return runGetOracleDatasetInfo(county);
    case "findPropertiesInArea":
      return runFindPropertiesInArea(county);
    case "queryPermits":
      return runQueryPermits(county);
    case "queryPlaces":
      return runQueryPlaces();
    default:
      return {
        ok: false,
        tool,
        status: "unsupported",
        reason: "This tool is documented for Donphan / @elephant-xyz/mcp. Use the maps below and run it in your agent runtime.",
      };
  }
}
