import chesterConfig from "../chester.json" with { type: "json" };
import chesterDemoConfig from "../chester-demo.json" with { type: "json" };
import montgomeryConfig from "../montgomery.json" with { type: "json" };

export type CoverageStatus = "published" | "unpublished" | "skipped" | "empty";

export type CoverageRow = {
  source: string;
  status: CoverageStatus;
  rows: string;
  note?: string;
};

export type CoverageSlug = "chester" | "chester-demo" | "montgomery" | "other";

/** Four-way Chester permit split. Do not lump GIS rows as UCC or roofing. */
export function chesterPermitClassNote(): string {
  const c = chesterConfig.sources.permits.classes;
  return `${c.smartGovUcc.toLocaleString("en-US")} West Chester SmartGov UCC; ${c.countyGisWell.toLocaleString("en-US")} well; ${c.countyGisSewage.toLocaleString("en-US")} sewage; ${c.countyGisAct247.toLocaleString("en-US")} Act 247 planning`;
}

export function chesterDemoPermitClassNote(): string {
  const p = chesterDemoConfig.sources.permits;
  const c = p.classes;
  return `${p.rowCount.toLocaleString("en-US")} total (${p.realCount.toLocaleString("en-US")} real: ${c.smartGovUcc.toLocaleString("en-US")} West Chester SmartGov UCC; ${c.countyGisWell.toLocaleString("en-US")} well; ${c.countyGisSewage.toLocaleString("en-US")} sewage; ${c.countyGisAct247.toLocaleString("en-US")} Act 247; + ${p.syntheticCount.toLocaleString("en-US")} synthetic roofing)`;
}

export function coverageRows(slug: CoverageSlug): CoverageRow[] {
  if (slug === "montgomery") {
    return [
      {
        source: "Appraisal",
        status: "published",
        rows: montgomeryConfig.ingest.publishedFolioCount.toLocaleString("en-US"),
        note: "YEAR_BUILT construction-year proxy on ~93%; not last reroof",
      },
      {
        source: "Permit records",
        status: "unpublished",
        rows: "0",
        note: "not harvested",
      },
      {
        source: "Ownership",
        status: "empty",
        rows: "0",
        note: "sale date and owner empty on the published files",
      },
      {
        source: "Contractor / BBB",
        status: "unpublished",
        rows: "0",
      },
      {
        source: "Business",
        status: "unpublished",
        rows: "0",
      },
      {
        source: "Sunbiz",
        status: "skipped",
        rows: "0",
      },
    ];
  }
  if (slug === "chester-demo") {
    const permits = chesterDemoConfig.sources.permits;
    return [
      {
        source: "Appraisal",
        status: "published",
        rows: chesterDemoConfig.ingest.publishedFolioCount.toLocaleString("en-US"),
        note: "includes coordinates; built_year fills are synthetic_demo",
      },
      {
        source: "Permit records",
        status: "published",
        rows: permits.rowCount.toLocaleString("en-US"),
        note: chesterDemoPermitClassNote(),
      },
      {
        source: "Roofing-classified permits",
        status: "published",
        rows: String(permits.roofingClassifiedSynthetic),
        note: `${permits.roofingClassifiedSynthetic} synthetic roofing (source_system = chester_synthetic_demo); real roofing-classified: ${permits.roofingClassifiedReal}`,
      },
      {
        source: "Ownership",
        status: "empty",
        rows: "0",
        note: "owner / mailing / deed synthesis out of scope for this demo dataset",
      },
      {
        source: "Contractor / BBB",
        status: "published",
        rows: String(permits.syntheticCount),
        note: "on synthetic demo roofing permits only; labeled synthetic_demo",
      },
      {
        source: "Business",
        status: "unpublished",
        rows: "0",
      },
      {
        source: "Sunbiz",
        status: "skipped",
        rows: "0",
      },
    ];
  }
  if (slug !== "chester") {
    return [
      {
        source: "Appraisal",
        status: "unpublished",
        rows: "n/a",
      },
      {
        source: "Permit records",
        status: "unpublished",
        rows: "0",
      },
      {
        source: "Sunbiz",
        status: "skipped",
        rows: "0",
      },
    ];
  }

  const permits = chesterConfig.sources.permits;
  return [
    {
      source: "Appraisal",
      status: "published",
      rows: chesterConfig.ingest.publishedFolioCount.toLocaleString("en-US"),
      note: "includes coordinates",
    },
    {
      source: "Permit records",
      status: "published",
      rows: permits.rowCount.toLocaleString("en-US"),
      note: chesterPermitClassNote(),
    },
    {
      source: "Roofing-classified permits",
      status: "empty",
      rows: String(permits.roofingClassifiedCount),
      note: "0 roof/roofing/reroof matches in the published table",
    },
    {
      source: "Ownership",
      status: "empty",
      rows: "0",
      note: "owner, mailing, and sale omitted on purpose on the published table",
    },
    {
      source: "Contractor / BBB",
      status: "unpublished",
      rows: "0",
    },
    {
      source: "Business",
      status: "unpublished",
      rows: "0",
    },
    {
      source: "Sunbiz",
      status: "skipped",
      rows: "0",
    },
  ];
}
