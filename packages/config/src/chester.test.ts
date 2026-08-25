import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assertSkipSunbiz,
  chesterConfig,
  chesterDemoConfig,
  chesterDemoIpnsNames,
  coverageRows,
  getContractorRosterUrl,
  getPermitTableUrl,
  getQueryTableUrl,
  hasPermitTable,
  hasQueryTable,
  ipnsNames,
  montgomeryConfig,
  roofAgeIsLive,
} from "./index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..", "..");

describe("chester county contract", () => {
  it("identifies Chester PA and skip-Sunbiz", () => {
    expect(chesterConfig.countySlug).toBe("chester");
    expect(chesterConfig.stateCode).toBe("PA");
    expect(chesterConfig.fips).toBe("42029");
    expect(chesterConfig.ingest.skipSunbiz).toBe(true);
    expect(chesterConfig.sources.sunbiz.enabled).toBe(false);
    expect(chesterConfig.sources.sunbiz.reason).toBe("state != FL");
    expect(() => assertSkipSunbiz()).not.toThrow();
    expect(chesterConfig.sources.appraisal.fieldLimitations.built_year.available).toBe(
      false,
    );
    expect(
      chesterConfig.sources.appraisal.fieldLimitations.built_year.queryPlaneValue,
    ).toBeNull();
    expect(chesterConfig.sources.appraisal.fieldLimitations.last_sale_date.available).toBe(
      false,
    );
    expect(chesterConfig.sources.appraisal.fieldLimitations.owner_name.available).toBe(
      false,
    );
  });

  it("locks Filebase IPNS names used by MCP and the explorer", () => {
    expect(ipnsNames()).toEqual([
      "oracle-query-table-chester",
      "oracle-dataset-coverage-chester",
      "oracle-run-history-chester",
      "oracle-open-data-chester",
      "oracle-permit-table-chester",
    ]);
    expect(chesterConfig.ipns.queryTableUrl).toBe(
      "https://ipfs.filebase.io/ipfs/QmZcSkDKh3rYMdR4vEzguHf3TKemNQCwyJeZGC7cZPqbtv",
    );
    expect(chesterConfig.ipns.openDataUrl).toBe(
      "https://ipfs.filebase.io/ipns/k51qzi5uqu5dkufqw7vyai70ir7cj5fi1lrr8tmim2411p8hajjumot9qwnb98",
    );
    expect(chesterConfig.ipns.queryTableIpns).toBe(
      "k51qzi5uqu5dj0c05c9wfurmcc8k2u9ab2g5huvu99uzc8j9knko565skvphk1",
    );
    expect(chesterConfig.ipns.permitTableIpns).toBe(
      "k51qzi5uqu5dk9d24upaa9nn9c8mpxi564nyeayc9u3fd5x199hj9qqhxf7pxy",
    );
    expect(chesterConfig.ipns.datasetCoverageUrl).toBe(
      "https://ipfs.filebase.io/ipns/k51qzi5uqu5di450jpo3vm2zmr0mz0klsws7yak2fvkrgs6csyu9hra0dv41pa",
    );
    expect(chesterConfig.ipns.runHistoryUrl).toBe(
      "https://ipfs.filebase.io/ipns/k51qzi5uqu5dhavub18szdce2527khmvh5zs5vxa5qqhbwbq32dii2zbmiru7u",
    );
    expect(chesterConfig.ipns.geoIndexUrl).toBe(
      "https://ipfs.filebase.io/ipns/k51qzi5uqu5dieb81sxl1wzmkv87rd86xyc25c4ndrm3kt31f5ylu4u2893ju5",
    );
    expect(chesterConfig.ipns.permitTableUrl).toBe(
      "https://ipfs.filebase.io/ipfs/QmTqH6JYjQEMbGPCxrR4YiVE9cK1Ewa7jZHH8yoGnJT8Xu",
    );
    expect(chesterConfig.sources.permits.publishStatus).toBe("published");
    expect(chesterConfig.ingest.publishedFolioCount).toBe(154497);
    expect(chesterConfig.ingest.geocodedFolioCount).toBe(154040);
    expect(chesterConfig.ingest.municipalityCovered).toBe(58);
    expect(chesterConfig.ingest.municipalityTotal).toBe(73);
    expect(chesterConfig.ingest.publishedMunicipalities).toHaveLength(15);
    expect(chesterConfig.ingest.publishedMunicipalities.map((m) => m.gisMuni).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 7, 9, 10, 12, 13, 16, 45, 48, 49, 70,
    ]);
    expect(chesterConfig.sources.permits.rowCount).toBe(2630);
    expect(chesterConfig.sources.permits.distinctCount).toBe(2630);
    expect(chesterConfig.sources.permits.sourceSystem).toBe("chester_permits");
    expect(chesterConfig.sources.permits.classes).toEqual({
      smartGovUcc: 153,
      countyGisWell: 1235,
      countyGisSewage: 1036,
      countyGisAct247: 206,
    });
    expect(chesterConfig.sources.permits.roofingClassifiedCount).toBe(0);
    expect(chesterConfig.demo.roofAgeYears).toBe(15);
    expect(chesterConfig.demo.longOpenYears).toBe(5);
    expect(chesterConfig.mcp.maps.PERMIT_QUERY_TABLE_MAP).toContain(
      "QmTqH6JYjQEMbGPCxrR4YiVE9cK1Ewa7jZHH8yoGnJT8Xu",
    );
    expect(getPermitTableUrl("chester")).toBe(chesterConfig.ipns.permitTableUrl);
    expect(hasPermitTable("chester")).toBe(true);
    expect(hasPermitTable("montgomery")).toBe(false);
  });

  it("keeps a run-history example that matches the schema identity", () => {
    const example = JSON.parse(
      readFileSync(
        join(root, "docs/contracts/run-history.chester.example.json"),
        "utf8",
      ),
    ) as {
      countySlug: string;
      stateCode: string;
      fips: string;
      ipnsName: string;
      runs: unknown[];
    };
    expect(example.countySlug).toBe("chester");
    expect(example.stateCode).toBe("PA");
    expect(example.fips).toBe("42029");
    expect(example.ipnsName).toBe("oracle-run-history-chester");
    expect(example.runs.length).toBeGreaterThanOrEqual(2);
  });

  it("distinguishes published permit records from roofing-classified matches", () => {
    const rows = coverageRows("chester");
    const appraisal = rows.find((r) => r.source === "Appraisal");
    const permits = rows.find((r) => r.source === "Permit records");
    const roofing = rows.find((r) => r.source === "Roofing-classified permits");
    const bbb = rows.find((r) => r.source === "Contractor / BBB");
    const business = rows.find((r) => r.source === "Business");
    expect(appraisal).toMatchObject({ status: "published", rows: "154,497" });
    expect(permits).toMatchObject({ status: "published", rows: "2,630" });
    expect(permits?.note).toMatch(/153/);
    expect(permits?.note).toMatch(/West Chester SmartGov/);
    expect(permits?.note).toMatch(/1,235/);
    expect(permits?.note).toMatch(/1,036/);
    expect(permits?.note).toMatch(/206/);
    expect(permits?.note).not.toMatch(/2,477/);
    const ownership = rows.find((r) => r.source === "Ownership");
    expect(ownership?.note?.toLowerCase()).toMatch(/omitted on purpose/);
    expect(roofing).toMatchObject({ status: "empty", rows: "0" });
    expect(roofing?.status).not.toBe("unpublished");
    expect(bbb?.status).not.toBe("published");
    expect(business?.status).not.toBe("published");
  });
});

describe("chester-demo synthetic dataset contract", () => {
  it("locks distinct chester-demo keys and never reuses unsuffixed chester labels", () => {
    expect(chesterDemoConfig.countySlug).toBe("chester-demo");
    expect(chesterDemoConfig.mcp.countyKey).toBe("chester-demo");
    expect(chesterDemoConfig.derivedFrom).toBe("chester");
    expect(chesterDemoConfig.fips).toBe("42029");
    expect(chesterDemoIpnsNames()).toEqual([
      "oracle-query-table-chester-demo",
      "oracle-permit-table-chester-demo",
    ]);
    expect(chesterDemoConfig.ipns.queryTableName).not.toBe(chesterConfig.ipns.queryTableName);
    expect(chesterDemoConfig.ipns.permitTableName).not.toBe(chesterConfig.ipns.permitTableName);
    expect(chesterDemoConfig.ipns.queryTableUrl).toBe(
      "https://ipfs.filebase.io/ipfs/QmY6FuumFtHJQoMCnBPDTSthQtCbt4d3EuiVZ6ZNnDy448",
    );
    expect(chesterDemoConfig.ipns.permitTableUrl).toBe(
      "https://ipfs.filebase.io/ipfs/QmPHfCkeedrsmEEaNLPtDEPPTw2kxprojXjJTybSrr4RoY",
    );
    expect(chesterDemoConfig.ipns.queryTableIpns).toBe(
      "k51qzi5uqu5djgydoov4gtuofttbqwjagugij9chb23lti2szwwpbt1j1fn50i",
    );
    expect(chesterDemoConfig.ipns.permitTableIpns).toBe(
      "k51qzi5uqu5dj2pohi39envctu4zrlhnrtp9xjse7kpovlkcouasfsl9ikne2i",
    );
    expect(chesterDemoConfig.ipns.contractorRosterUrl).toBe(
      "https://ipfs.filebase.io/ipfs/QmQCY8fnQgAwwtdofHe9TKgesLfpqMWuRpVQumZ2ru6NMC",
    );
    expect(chesterDemoConfig.ipns.ragCorpusUrl).toBe(
      "https://ipfs.filebase.io/ipfs/QmY9SdpRj2pHxSMJNCTRzWfbMPe37hikpevT8qHeEnQ7Yp",
    );
    expect(chesterDemoConfig.ipns.datasetCoverageUrl).toBeNull();
    expect(chesterDemoConfig.ipns.openDataUrl).toBeNull();
  });

  it("locks synthetic counts, labeling, and detection predicates", () => {
    expect(chesterDemoConfig.ingest.publishedFolioCount).toBe(87274);
    expect(chesterDemoConfig.ingest.municipalityCovered).toBe(42);
    expect(chesterDemoConfig.ingest.municipalityTotal).toBe(73);
    expect(chesterDemoConfig.sources.permits.rowCount).toBe(3130);
    expect(chesterDemoConfig.sources.permits.realCount).toBe(2630);
    expect(chesterDemoConfig.sources.permits.syntheticCount).toBe(500);
    expect(chesterDemoConfig.sources.permits.syntheticSourceSystem).toBe(
      "chester_synthetic_demo",
    );
    expect(chesterDemoConfig.sources.permits.syntheticIdPrefix).toBe("SYNTHETIC-CHESTER-");
    expect(chesterDemoConfig.sources.permits.classes).toEqual({
      smartGovUcc: 153,
      countyGisWell: 1235,
      countyGisSewage: 1036,
      countyGisAct247: 206,
    });
    expect(chesterDemoConfig.labeling.uiBadge).toBe(
      "Synthetic demo signal — clearly labeled for evaluation.",
    );
    expect(chesterDemoConfig.labeling.roofAgeDisclaimer).toMatch(/synthetic_demo/);
    expect(chesterDemoConfig.labeling.coverageDisclaimer).toMatch(/42 of 73/);
    expect(chesterDemoConfig.detection.properties).toBe(
      "built_year_source = 'synthetic_demo'",
    );
    expect(chesterDemoConfig.detection.permits).toBe(
      "source_system = 'chester_synthetic_demo'",
    );
    expect(getPermitTableUrl("chester-demo")).toBe(chesterDemoConfig.ipns.permitTableUrl);
    expect(getQueryTableUrl("chester-demo")).toBe(chesterDemoConfig.ipns.queryTableUrl);
    expect(getContractorRosterUrl("chester-demo")).toBe(
      chesterDemoConfig.ipns.contractorRosterUrl,
    );
    expect(hasPermitTable("chester-demo")).toBe(true);
    expect(hasQueryTable("chester-demo")).toBe(true);
    expect(roofAgeIsLive("chester-demo")).toBe(true);
    expect(roofAgeIsLive("chester")).toBe(false);
  });

  it("lists demo coverage rows with synthetic roof age and contractor signals", () => {
    const rows = coverageRows("chester-demo");
    expect(rows.find((r) => r.source === "Appraisal")).toMatchObject({
      status: "published",
      rows: "87,274",
    });
    expect(rows.find((r) => r.source === "Appraisal")?.note).toMatch(/synthetic_demo/);
    expect(rows.find((r) => r.source === "Permit records")).toMatchObject({
      status: "published",
      rows: "3,130",
    });
    expect(rows.find((r) => r.source === "Roofing-classified permits")).toMatchObject({
      status: "published",
      rows: "500",
    });
    expect(rows.find((r) => r.source === "Contractor / BBB")).toMatchObject({
      status: "published",
      rows: "500",
    });
    expect(rows.find((r) => r.source === "Ownership")?.status).toBe("empty");
  });
});

describe("montgomery roof-age fallback contract", () => {
  it("locks Montgomery query-table IPNS and built_year availability", () => {
    expect(montgomeryConfig.countySlug).toBe("montgomery");
    expect(montgomeryConfig.role).toBe("roof-age-fallback");
    expect(montgomeryConfig.fips).toBe("42091");
    expect(montgomeryConfig.sources.appraisal.fieldLimitations.built_year.available).toBe(
      true,
    );
    expect(montgomeryConfig.ipns.permitTableUrl).toBeNull();
    expect(montgomeryConfig.ingest.publishedFolioCount).toBe(26444);
    expect(montgomeryConfig.ingest.publishedMunicipalities).toHaveLength(11);
    expect(montgomeryConfig.ipns.queryTableIpns).toBe(
      "k51qzi5uqu5didhiyj6zgu691d5bfbz5ard4bvor4t0x7rxca1mtw66gcc7kgu",
    );
    expect(montgomeryConfig.ipns.queryTableUrl).toBe(
      "https://ipfs.filebase.io/ipns/k51qzi5uqu5didhiyj6zgu691d5bfbz5ard4bvor4t0x7rxca1mtw66gcc7kgu",
    );
  });

  it("does not merge Montgomery into Chester IPNS names", () => {
    expect(hasQueryTable("chester")).toBe(true);
    expect(hasQueryTable("montgomery")).toBe(true);
    expect(hasQueryTable("delaware")).toBe(false);
    expect(getQueryTableUrl("montgomery")).not.toBe(getQueryTableUrl("chester"));
    expect(roofAgeIsLive("montgomery")).toBe(true);
    expect(roofAgeIsLive("chester")).toBe(false);
  });

  it("lists Montgomery unpublished sources next to the roof-age proxy", () => {
    const rows = coverageRows("montgomery");
    expect(rows.find((r) => r.source === "Appraisal")?.note?.toLowerCase()).toMatch(
      /construction-year proxy/,
    );
    expect(rows.find((r) => r.source === "Permit records")).toMatchObject({
      status: "unpublished",
    });
    expect(rows.find((r) => r.source === "Ownership")?.status).toBe("empty");
    expect(rows.find((r) => r.source === "Contractor / BBB")?.status).toBe("unpublished");
    expect(rows.find((r) => r.source === "Business")?.status).toBe("unpublished");
  });
});
