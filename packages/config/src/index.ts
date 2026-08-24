import chester from "../chester.json" with { type: "json" };
import chesterDemo from "../chester-demo.json" with { type: "json" };
import montgomery from "../montgomery.json" with { type: "json" };

export type CountySlug = "chester" | "chester-demo" | "montgomery" | "delaware" | "bucks";

export type ChesterConfig = typeof chester;
export type ChesterDemoConfig = typeof chesterDemo;
export type MontgomeryConfig = typeof montgomery;

export const chesterConfig: ChesterConfig = chester;
export const chesterDemoConfig: ChesterDemoConfig = chesterDemo;
export const montgomeryConfig: MontgomeryConfig = montgomery;

export function assertSkipSunbiz(config: ChesterConfig = chesterConfig): void {
  if (config.sources.sunbiz.enabled || !config.ingest.skipSunbiz) {
    throw new Error("Chester PA must skip sunbiz-corporate-ingest (state != FL)");
  }
}

export function ipnsNames(config: ChesterConfig = chesterConfig): string[] {
  return [
    config.ipns.queryTableName,
    config.ipns.datasetCoverageName,
    config.ipns.runHistoryName,
    config.ipns.openDataName,
    config.ipns.permitTableName,
  ];
}

export function chesterDemoIpnsNames(config: ChesterDemoConfig = chesterDemoConfig): string[] {
  return [config.ipns.queryTableName, config.ipns.permitTableName];
}

/** Counties whose query-table Parquet is wired in this explorer. */
export function hasQueryTable(slug: CountySlug): boolean {
  return slug === "chester" || slug === "chester-demo" || slug === "montgomery";
}

export function getQueryTableUrl(slug: CountySlug): string | null {
  if (slug === "chester") return chesterConfig.ipns.queryTableUrl;
  if (slug === "chester-demo") return chesterDemoConfig.ipns.queryTableUrl;
  if (slug === "montgomery") return montgomeryConfig.ipns.queryTableUrl;
  return null;
}

/** Stable Filebase IPNS key for the property query-table artifact (re-pointed each publish). */
export function getQueryTableIpnsKey(slug: CountySlug): string | null {
  if (slug === "chester") return chesterConfig.ipns.queryTableIpns;
  if (slug === "chester-demo") return chesterDemoConfig.ipns.queryTableIpns;
  if (slug === "montgomery") return montgomeryConfig.ipns.queryTableIpns;
  return null;
}

export function getDatasetCoverageUrl(slug: CountySlug): string | null {
  if (slug === "chester") return chesterConfig.ipns.datasetCoverageUrl;
  if (slug === "montgomery") return montgomeryConfig.ipns.datasetCoverageUrl;
  // chester-demo publishes no coverage artifact
  return null;
}

export function hasPermitTable(slug: CountySlug): boolean {
  if (slug === "chester") return chesterConfig.ipns.permitTableUrl != null;
  if (slug === "chester-demo") return chesterDemoConfig.ipns.permitTableUrl != null;
  return false;
}

export function getPermitTableUrl(slug: CountySlug): string | null {
  if (slug === "chester") return chesterConfig.ipns.permitTableUrl;
  if (slug === "chester-demo") return chesterDemoConfig.ipns.permitTableUrl;
  return null;
}

/** Stable Filebase IPNS key for the permit query-table artifact. */
export function getPermitTableIpnsKey(slug: CountySlug): string | null {
  if (slug === "chester") return chesterConfig.ipns.permitTableIpns;
  if (slug === "chester-demo") return chesterDemoConfig.ipns.permitTableIpns;
  return null;
}

export function getContractorRosterUrl(slug: CountySlug): string | null {
  if (slug === "chester-demo") return chesterDemoConfig.ipns.contractorRosterUrl;
  return null;
}

export function roofAgeIsLive(slug: CountySlug): boolean {
  if (slug === "chester-demo") {
    return chesterDemoConfig.sources.appraisal.fieldLimitations.built_year.available;
  }
  return (
    slug === "montgomery" &&
    montgomeryConfig.sources.appraisal.fieldLimitations.built_year.available
  );
}

/** Geography for map/muni catalog — demo reuses real Chester outlines. */
export function geographySlug(slug: CountySlug): "chester" | "montgomery" | "delaware" | "bucks" {
  if (slug === "chester-demo") return "chester";
  if (slug === "chester") return "chester";
  if (slug === "montgomery") return "montgomery";
  if (slug === "delaware") return "delaware";
  return "bucks";
}

export {
  chesterPermitClassNote,
  coverageRows,
  type CoverageRow,
  type CoverageStatus,
} from "./coverage.js";
