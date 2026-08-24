import { chesterConfig, chesterDemoConfig, montgomeryConfig } from "@oracle-pi/config";
import type { CountySlug, DatasetKind } from "@/counties";

import type { PermitCountResult } from "@/published-counts";

/** Placeholder for missing table or stat values. */
export const MISSING = "n/a";

export const IDLE_STATUS_HINT =
  "The ingest database is paused. Searches here load public files in this browser.";

export const QUERY_IDLE =
  "Set a place and a radius, then run query. You are searching published files in this browser.";

/** Visible while DuckDB-wasm loads and IPFS Parquet is registered (first run is slowest). */
export const DUCKDB_LOADING_COPY =
  "Loading DuckDB in this browser and fetching published Parquet from IPFS. First run may take about 20 seconds.";

export type QueryHowKind = "chester" | "chester-demo" | "montgomery" | "fallback";

export function queryHowKindFromDataset(kind: DatasetKind): QueryHowKind {
  if (kind === "chester-demo") return "chester-demo";
  if (kind === "chester-real") return "chester";
  if (kind === "montgomery") return "montgomery";
  return "fallback";
}

/** @deprecated Prefer queryHowKindFromDataset(datasetKind). */
export function queryHowKind(slug: string, isPrimary: boolean): QueryHowKind {
  if (slug === "chester-demo") return "chester-demo";
  if (isPrimary || slug === "chester") return "chester";
  if (slug === "montgomery") return "montgomery";
  return "fallback";
}

export function queryLede(args: {
  kind: QueryHowKind;
  centerName: string;
  radiusMiles: number;
  roofYears: number;
  countyName: string;
}): string {
  if (args.kind === "chester-demo") {
    return `Try a radius search: parcels within ${args.radiusMiles} miles of ${args.centerName}, then keep roofs ${args.roofYears} years or older. Roof ages here are labeled synthetic demo signals, not Chester County GIS facts. Open roofing permits and contractor/BBB appear on synthetic rows only.`;
  }
  if (args.kind === "chester") {
    return `Try a radius search: parcels within ${args.radiusMiles} miles of ${args.centerName}. Coatesville is about 12 miles west, so it will not show up in that circle. Chester (real) has no year-built, so roof age is not a filter here. The README roofs-older-than-15-years walk is scored on Montgomery (PASDA YEAR_BUILT). Chester (demo data) is labeled synthetic roof age only.`;
  }
  if (args.kind === "montgomery") {
    return `Try a radius search: parcels within ${args.radiusMiles} miles of ${args.centerName}, then keep roofs ${args.roofYears} years or older from published year-built (construction-year proxy, not last reroof). These rows stay on Montgomery files. They never mix into Chester.`;
  }
  return `${args.countyName} is listed as a fallback when Chester is missing a source. This explorer does not have a published query table for it yet.`;
}

export function dataSourceLede(kind: QueryHowKind, countyName: string): string {
  if (kind === "chester-demo") {
    return "This page is the inventory for Chester (demo data): same 42 of 73 municipalities as real Chester, with labeled synthetic roof ages and synthetic roofing permits. Query searches those public files in your browser.";
  }
  if (kind === "chester") {
    return "This page is the inventory: what we published for Chester (real), and what we did not. Query searches those public files in your browser. The ingest database stays paused.";
  }
  if (kind === "montgomery") {
    return "Use Montgomery when you need roof age from real PASDA YEAR_BUILT. Most parcels here have year-built as a construction-year proxy, not last reroof. Nothing on this page is mixed into Chester.";
  }
  return `${countyName} is a named Pennsylvania fallback when a Chester source is missing. No query table is wired in this explorer.`;
}

export const MCP_LEDE_INTRO =
  "This tab documents the MCP tool catalog against the same published files as Query. Each Run button below exercises one tool in this explorer with DuckDB-wasm. That is a browser demo, not a hosted MCP server in your IDE.";

export const MCP_MAPS_HEADING = "Connect this MCP in Cursor";

export const MCP_MAPS_LEDE_PARTS = {
  lead:
    "Use the JSON snippet to configure @elephant-xyz/mcp in Cursor and make agents like Donphan, Elephant's Oracle exploration agent, available in your environment.",
  middle: "You do not need the JSON to try the Run buttons below.",
  tailBefore: "Once configured it will use the same published Parquet as ",
  tailAfter: " here.",
} as const;

export const MCP_MAPS_LEDE = `${MCP_MAPS_LEDE_PARTS.lead} ${MCP_MAPS_LEDE_PARTS.middle} ${MCP_MAPS_LEDE_PARTS.tailBefore}Query${MCP_MAPS_LEDE_PARTS.tailAfter}`;

export const MCP_MAPS_SUMMARY = "Show JSON snippet";

export function mcpMapsAgentNote(countyKey: string): string {
  return `Application maps for @elephant-xyz/mcp. Paste into your MCP server env, restart the process, then call tools with county: "${countyKey}".`;
}

/** Hover/focus hint on MCP Run buttons (browser demo vs full MCP server). */
export function mcpRunTooltip(toolName: string): string {
  if (toolName === "queryPlaces") {
    return "This explorer has a browser demo for this tool. Run shows that Overture places are still unpublished for Chester and Montgomery.";
  }
  return "This explorer has a browser demo for this tool. It runs against the same published Parquet as Query, with DuckDB-wasm. Use the JSON maps above for Cursor or Donphan.";
}

export const MCP_EXAMPLES_LEDE =
  "These are the demo transcript questions. Tools and expected answers follow what the published files actually contain for the selected county.";

export function mcpExamplesLede(kind: QueryHowKind): string {
  if (kind === "chester") {
    return "These are the demo transcript questions. On Chester (real), the roofs-older-than-15-years ask is scored with county: \"montgomery\" (PASDA YEAR_BUILT). Chester built_year stays NULL. Open-permit answers stay on the published Chester table: 153 West Chester SmartGov UCC, 0 roofing-classified.";
  }
  if (kind === "chester-demo") {
    return "These are the demo transcript questions on labeled synthetic Chester demo files. Roof age, roofing permits, and contractor/BBB on this county are synthetic_demo signals, not Chester GIS facts.";
  }
  if (kind === "montgomery") {
    return "These are the demo transcript questions for Montgomery files. Roof age uses YEAR_BUILT as a construction-year proxy. Montgomery permits are unpublished.";
  }
  return MCP_EXAMPLES_LEDE;
}

export function mcpRoofAgeExpected(kind: QueryHowKind): string {
  if (kind === "chester-demo") {
    return "Geocoded Chester demo parcels. built_year is filled with labeled synthetic_demo signals (~60% roofs ≥ 15y). Not real Chester County GIS roof ages. Coverage remains 42 of 73 municipalities.";
  }
  if (kind === "montgomery") {
    return "Montgomery files only (~93% YEAR_BUILT). Age is a construction-year proxy, not last reroof. Do not copy those years onto Chester rows. Montgomery permits are unpublished.";
  }
  return 'Cannot score on county: "chester". Chester GIS does not publish year-built; built_year is NULL. README demo path: call findPropertiesInArea and queryProperties with county: "montgomery" (PASDA YEAR_BUILT construction-year proxy, ~93%). Do not copy Montgomery years onto Chester rows.';
}

export function mcpRoofAgeToolsNote(kind: QueryHowKind): string | null {
  if (kind === "chester-demo") return 'with county: "chester-demo"';
  if (kind === "chester") return 'Chester (real) cannot fill built_year. Score this prompt with county: "montgomery".';
  if (kind === "montgomery") return 'with county: "montgomery"';
  return null;
}

export function mcpPermitExpected(kind: QueryHowKind): string {
  if (kind === "chester-demo") {
    return "Demo permit table (~3,130 rows): 2,630 real + ~500 synthetic roofing (source_system = chester_synthetic_demo, id prefix SYNTHETIC-CHESTER-). Synthetic rows include contractor names and BBB from the roster. Real rows keep SmartGov UCC vs county GIS health/planning. Synthetic demo signal — clearly labeled for evaluation.";
  }
  return "Score on published Chester permits (live COUNT), not invented roofing rows. 153 West Chester SmartGov UCC candidates carry status and open duration; 1,235 well / 1,036 sewage / 206 Act 247 are county GIS health/planning, not roofing UCC. Municipal UCC is West Chester only. Roofing-classified: 0. Contractor/BBB are not on this table. queryPlaces is unpublished.";
}

export const COUNTY_PICKER_DESCRIPTION =
  "Chester (real) is the published county records and the default. Montgomery is the neighbor with PASDA YEAR_BUILT as a construction-year roof-age proxy — use it for the roofs-older-than-15-years transcript question. Chester (demo data) is a labeled synthetic dataset for roof age, open roofing permits, and contractor/BBB. Rows from a neighbor never mix into Chester files.";

export const QUERY_HOW_LABEL = "How to query";

/** Dimmed note under map municipality shortcuts in the query center picker. */
export function mapMunicipalityShortcutsNote(slug: CountySlug): string {
  if (slug === "montgomery") {
    const { municipalityCovered, municipalityTotal } = montgomeryConfig.ingest;
    return `Shortcuts are municipalities ingested and published so far (${municipalityCovered} of ${municipalityTotal}). Click the map for any other center.`;
  }
  if (slug === "chester" || slug === "chester-demo") {
    return "Shortcuts are a subset of published municipalities on the map picker. Click the map for any other center.";
  }
  return "No municipalities ingested for this county yet. Click the map to set coordinates.";
}

/** Legend under query filters and results when empty fields are by design. */
export function queryIntentNote(
  kind: QueryHowKind,
  permitCounts?: PermitCountResult | null,
): string {
  if (kind === "montgomery") {
    return "n/a is intentional. Roof age is a construction-year proxy from YEAR_BUILT (not last reroof), and is missing only when that parcel has no YEAR_BUILT. Last sale, owner, and tenure stay empty on the published files. Permits are unpublished: there is no published permit file.";
  }
  if (kind === "fallback") {
    return "n/a is intentional. This county has no published query table here, so those fields stay empty.";
  }
  if (kind === "chester-demo") {
    const permitDetail = permitCounts
      ? ` (${permitCounts.total.toLocaleString("en-US")} rows: ${permitCounts.realCount?.toLocaleString("en-US") ?? "…"} real + ${permitCounts.syntheticCount?.toLocaleString("en-US") ?? "…"} synthetic roofing; roofing-classified: ${permitCounts.roofingClassified})`
      : "";
    return `${chesterDemoConfig.labeling.roofAgeDisclaimer} ${chesterDemoConfig.labeling.coverageDisclaimer} Owner/sale stay empty. Run query joins parcels in radius to the demo permit table${permitDetail}. Contractor/BBB appear on synthetic rows only. ${chesterDemoConfig.labeling.uiBadge}`;
  }
  const permitDetail = permitCounts
    ? ` (${permitCounts.total.toLocaleString("en-US")} rows: ${permitCounts.smartGovUcc.toLocaleString("en-US")} West Chester SmartGov UCC, ${permitCounts.countyGisWell.toLocaleString("en-US")} well, ${permitCounts.countyGisSewage.toLocaleString("en-US")} sewage, ${permitCounts.countyGisAct247.toLocaleString("en-US")} Act 247 planning; roofing-classified: ${permitCounts.roofingClassified})`
    : "";
  return `n/a is intentional. Chester GIS does not publish year-built, so roof age is not a filter on Chester (real). Owner, mailing, and sale are omitted on purpose on the published table. Run query joins parcels in radius to the published permit table${permitDetail}; roofing-classified matches are computed, not assumed. Municipal UCC is West Chester only, not all published munis.`;
}

export function queryHowSections(
  kind: QueryHowKind,
  countyName: string,
  permitCounts?: PermitCountResult | null,
): { title: string; body: string }[] {
  if (kind === "montgomery") {
    return [
      {
        title: "Start with the form",
        body: "Place and radius are set to a Norristown example, with roofs 15 years or older turned on. Run query to see published parcels in that circle.",
      },
      {
        title: "Roof age",
        body: "Year-built is published here (PASDA YEAR_BUILT on about 93% of folios) as a construction-year roof-age proxy, not last reroof. Those ages stay on Montgomery files. Do not copy them onto Chester rows.",
      },
      {
        title: "Permits and contractors",
        body: "Open roofing permits, contractor names, and BBB scores are not in this table. Do not invent them.",
      },
      {
        title: "Ownership",
        body: "Tenure is not a filter. Last sale, when present, is a deed calendar day, not an owner name.",
      },
    ];
  }
  if (kind === "fallback") {
    return [
      {
        title: "No table on this county yet",
        body: `${countyName} is listed when Chester is missing a source. This explorer has no published query table for it. Switch to Chester (demo data) for labeled roof age and open roofing permits, Chester (real) for published county records, or Montgomery for PASDA YEAR_BUILT.`,
      },
    ];
  }
  if (kind === "chester-demo") {
    return [
      {
        title: "Start with the form",
        body: "Place and radius are already a West Chester example, with roofs 15 years or older turned on. Run query to see published parcels in that circle. Coatesville is about 12 miles west, so it stays outside a 5-mile radius.",
      },
      {
        title: "Roof age",
        body: chesterDemoConfig.labeling.roofAgeDisclaimer,
      },
      {
        title: "Permits and contractors",
        body: permitCounts
          ? `Run query joins parcels in radius to the demo permit table (${permitCounts.total.toLocaleString("en-US")} rows: ${permitCounts.realCount?.toLocaleString("en-US") ?? "…"} real + ${permitCounts.syntheticCount?.toLocaleString("en-US") ?? "…"} synthetic). Real rows keep the 153/1,235/1,036/206 provenance split. Synthetic roofing rows carry contractor names; BBB grades come from the published roster. ${chesterDemoConfig.labeling.uiBadge}`
          : `Run query joins parcels in radius to the demo permit table (3,130 rows: 2,630 real + 500 synthetic roofing). Synthetic rows carry contractor names; BBB grades come from the published roster. ${chesterDemoConfig.labeling.uiBadge}`,
      },
      {
        title: "Ownership",
        body: "Tenure is not a filter. Owner / mailing / deed synthesis is out of scope for this demo dataset.",
      },
      {
        title: "Coverage",
        body: chesterDemoConfig.labeling.coverageDisclaimer,
      },
    ];
  }
  return [
    {
      title: "Start with the form",
      body: "Place and radius are already a West Chester example. Run query to see published parcels in that circle. Coatesville is about 12 miles west, so it stays outside a 5-mile radius.",
    },
    {
      title: "Roof age",
      body: "Chester GIS does not publish year-built, so that filter stays empty on Chester (real). The README roofs-older-than-15-years walk is scored on Montgomery: open the county name and switch to Montgomery for PASDA YEAR_BUILT. Chester (demo data) is labeled synthetic roof age only.",
    },
    {
      title: "Permits and contractors",
      body: permitCounts
        ? `Run query joins parcels in radius to the published permit table (${permitCounts.total.toLocaleString("en-US")} rows): ${permitCounts.smartGovUcc.toLocaleString("en-US")} West Chester SmartGov UCC candidates, ${permitCounts.countyGisWell.toLocaleString("en-US")} well, ${permitCounts.countyGisSewage.toLocaleString("en-US")} sewage, and ${permitCounts.countyGisAct247.toLocaleString("en-US")} Act 247 planning. Municipal UCC is West Chester only — Coatesville SmartGov is catalogued, not harvested. Roofing-classified rows are computed from type and description; the county-wide table currently has ${permitCounts.roofingClassified}. Contractor names and BBB scores are not on these rows.`
        : "Run query joins parcels in radius to the published permit table. Municipal UCC is West Chester only — Coatesville SmartGov is catalogued, not harvested. Roofing-classified rows are computed from type and description. Contractor names and BBB scores are not on these rows.",
    },
    {
      title: "Ownership",
      body: "Tenure is not a filter. Owner, mailing, and sale are omitted on purpose on the published Chester table. Last sale, when present, is a deed calendar day, not an owner name.",
    },
  ];
}

/** Query results Permits cell for a parcel row. */
export function queryPermitCellNote(
  kind: QueryHowKind,
  counts?: { total: number; roofing: number },
): string {
  if ((kind === "chester" || kind === "chester-demo") && counts) {
    return `${counts.total} in radius · ${counts.roofing} roofing`;
  }
  if (kind === "chester" || kind === "chester-demo") {
    return "run query to join permits";
  }
  if (kind === "montgomery") {
    return "unpublished";
  }
  return MISSING;
}

export function queryPermitBanner(args: {
  totalInRadius: number;
  roofingInRadius: number;
  openInRadius: number;
  kind?: QueryHowKind;
}): string {
  if (args.kind === "chester-demo") {
    return `Chester demo permit records in radius: ${args.totalInRadius.toLocaleString("en-US")} · roofing-classified: ${args.roofingInRadius} · open/issued: ${args.openInRadius.toLocaleString("en-US")}.`;
  }
  return `Chester permit records in radius: ${args.totalInRadius.toLocaleString("en-US")} · roofing-classified: ${args.roofingInRadius} · open/issued: ${args.openInRadius.toLocaleString("en-US")}. This is not a roofing-only list.`;
}

/** Screen-reader caption for the parcel results table. */
export function queryResultsTableCaption(kind: QueryHowKind, countyName: string): string {
  if (kind === "chester-demo") {
    return `Appraisal rows on ${countyName} demo files. Roof ages marked synthetic_demo are demo signals. Permit counts join the published Chester demo permit table by parcel identifier. Owner/sale stay empty.`;
  }
  const base = `Appraisal rows on ${countyName} public files. Last sale is the published deed date (calendar day). Owner name, owner location, contractor, and BBB are not on these rows.`;
  if (kind === "chester") {
    return `${base} Permit counts join the published Chester permit table by parcel identifier.`;
  }
  if (kind === "montgomery") {
    return `${base} Montgomery has no published permit file in this explorer; permit counts stay empty.`;
  }
  return base;
}

/** Intro under the permit-results heading when a join ran. */
export function queryPermitSectionNote(kind: QueryHowKind): string {
  if (kind === "chester-demo") {
    return `Joined to parcels above by parcel identifier. Synthetic demo roofing rows show contractor names and BBB from the roster. Real rows keep SmartGov UCC vs county GIS health/planning. ${chesterDemoConfig.labeling.uiBadge}`;
  }
  if (kind !== "chester") {
    return "";
  }
  return "Joined to parcels above by parcel identifier. Source classes are honest: West Chester SmartGov UCC vs county GIS health/planning. Contractor and BBB are not on these rows.";
}

export function roofAgeMetricNote(kind: QueryHowKind): string {
  if (kind === "chester-demo") return "synthetic demo signal";
  if (kind === "montgomery") return "construction-year proxy";
  return "";
}

/** Re-export for pages that need the badge string. */
export const CHESTER_DEMO_UI_BADGE = chesterDemoConfig.labeling.uiBadge;
export const CHESTER_DEMO_ROOF_AGE_DISCLAIMER = chesterDemoConfig.labeling.roofAgeDisclaimer;
