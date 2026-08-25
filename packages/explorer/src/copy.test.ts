import { describe, expect, it } from "vitest";
import {
  queryHowSections,
  queryIntentNote,
  queryPermitBanner,
  queryPermitCellNote,
  queryPermitSectionNote,
  queryResultsTableCaption,
  DUCKDB_LOADING_COPY,
  MCP_LEDE_INTRO,
  MCP_MAPS_HEADING,
  MCP_MAPS_LEDE,
  mcpMapsAgentNote,
  mcpPermitExpected,
  mcpRoofAgeExpected,
  mcpRoofAgeToolsNote,
  mcpExamplesLede,
  mcpRunTooltip,
} from "./copy.ts";

describe("MCP copy", () => {
  it("explains visible DuckDB loading wait", () => {
    expect(DUCKDB_LOADING_COPY.toLowerCase()).toMatch(/duckdb/);
    expect(DUCKDB_LOADING_COPY.toLowerCase()).toMatch(/ipfs/);
    expect(DUCKDB_LOADING_COPY).toMatch(/20 seconds/);
  });

  it("does not claim an in-app agent chat", () => {
    expect(MCP_LEDE_INTRO.toLowerCase()).not.toContain("chat");
    expect(MCP_LEDE_INTRO).toMatch(/duckdb-wasm/i);
    expect(MCP_LEDE_INTRO.toLowerCase()).not.toMatch(/run below exercises/);
  });

  it("talks to humans on the maps lede and to MCP clients in the disclosure", () => {
    expect(MCP_MAPS_HEADING.toLowerCase()).toMatch(/cursor/);
    expect(MCP_MAPS_LEDE.toLowerCase()).toMatch(/json snippet/);
    expect(MCP_MAPS_LEDE.toLowerCase()).toMatch(/run button/);
    expect(MCP_MAPS_LEDE.toLowerCase()).toMatch(/once configured/);
    expect(MCP_MAPS_LEDE).toMatch(/Donphan/);
    expect(MCP_MAPS_LEDE.toLowerCase()).toMatch(/exploration agent/);
    expect(MCP_MAPS_LEDE.toLowerCase()).not.toMatch(/restart the mcp process/);
    expect(mcpMapsAgentNote("chester")).toMatch(/restart the process/i);
    expect(mcpMapsAgentNote("chester")).toMatch(/@elephant-xyz\/mcp/);
    expect(MCP_LEDE_INTRO.toLowerCase()).not.toMatch(/agents pass/);
    expect(mcpMapsAgentNote("montgomery")).toContain('county: "montgomery"');
  });

  it("directs Chester (real) roof-age transcript to Montgomery", () => {
    expect(mcpRoofAgeExpected("chester")).toMatch(/county: "montgomery"/);
    expect(mcpRoofAgeExpected("chester").toLowerCase()).toMatch(/cannot score/);
    expect(mcpRoofAgeToolsNote("chester") ?? "").toMatch(/montgomery/);
    expect(mcpExamplesLede("chester")).toMatch(/montgomery/);
    expect(mcpPermitExpected("chester")).toMatch(/153/);
    expect(mcpPermitExpected("chester")).toMatch(/Roofing-classified: 0/);
  });

  it("explains browser demo on Run tooltips", () => {
    expect(mcpRunTooltip("getOracleDatasetInfo")).toMatch(/browser demo/i);
    expect(mcpRunTooltip("getOracleDatasetInfo").toLowerCase()).toMatch(/duckdb-wasm/);
    expect(mcpRunTooltip("queryPlaces").toLowerCase()).toMatch(/unpublished/);
  });
});

describe("Chester query copy", () => {
  it("does not claim Chester permits are unpublished", () => {
    const note = queryIntentNote("chester");
    expect(note.toLowerCase()).not.toContain("unpublished");
    expect(note.toLowerCase()).toMatch(/roofing-classified/);
    expect(note.toLowerCase()).toMatch(/joins parcels in radius/);
  });

  it("includes live permit counts when provided", () => {
    const note = queryIntentNote("chester", {
      total: 2630,
      distinct: 2630,
      smartGovUcc: 153,
      countyGisWell: 1235,
      countyGisSewage: 1036,
      countyGisAct247: 206,
      roofingClassified: 0,
    });
    expect(note).toMatch(/2,630/);
    expect(note).toMatch(/153/);
  });

  it("describes published permit records without calling them roofing UCC", () => {
    const permits = queryHowSections("chester", "Chester County").find(
      (s) => s.title === "Permits and contractors",
    );
    expect(permits?.body.toLowerCase()).not.toContain("unpublished");
    expect(permits?.body.toLowerCase()).toMatch(/roofing-classified/);
    expect(permits?.body).toMatch(/West Chester/);
    expect(permits?.body).toMatch(/Coatesville SmartGov/);
  });

  it("uses live permit breakdown in how-to when counts are provided", () => {
    const permits = queryHowSections("chester", "Chester County", {
      total: 2630,
      distinct: 2630,
      smartGovUcc: 153,
      countyGisWell: 1235,
      countyGisSewage: 1036,
      countyGisAct247: 206,
      roofingClassified: 0,
    }).find((s) => s.title === "Permits and contractors");
    expect(permits?.body).toMatch(/2,630/);
    expect(permits?.body).toMatch(/153/);
  });

  it("formats joined permit counts on parcel rows", () => {
    expect(queryPermitCellNote("chester", { total: 3, roofing: 0 })).toBe(
      "3 in radius · 0 roofing",
    );
    expect(queryPermitBanner({ totalInRadius: 12, roofingInRadius: 0, openInRadius: 2 })).toMatch(
      /roofing-classified: 0/,
    );
  });

  it("labels Montgomery year-built as a construction-year proxy", () => {
    const roof = queryHowSections("montgomery", "Montgomery County").find(
      (s) => s.title === "Roof age",
    );
    expect(roof?.body.toLowerCase()).toMatch(/proxy/);
    expect(roof?.body.toLowerCase()).toMatch(/not last reroof/);
    expect(queryIntentNote("montgomery").toLowerCase()).toMatch(/construction-year proxy/);
  });

  it("states Chester owner and sale are omitted on purpose", () => {
    const ownership = queryHowSections("chester", "Chester County").find(
      (s) => s.title === "Ownership",
    );
    expect(ownership?.body.toLowerCase()).toMatch(/omitted on purpose/);
    expect(queryIntentNote("chester").toLowerCase()).toMatch(/omitted on purpose/);
    expect(
      queryHowSections("chester", "Chester County").find((s) => s.title === "Roof age")?.body,
    ).toMatch(/Montgomery/);
  });

  it("does not reference Chester permits on Montgomery result captions", () => {
    const caption = queryResultsTableCaption("montgomery", "Montgomery County");
    expect(caption.toLowerCase()).not.toMatch(/chester permit/);
    expect(caption.toLowerCase()).toMatch(/no published permit file/);
    expect(queryPermitSectionNote("montgomery")).toBe("");
    expect(queryPermitSectionNote("chester")).toMatch(/West Chester SmartGov/);
  });

  it("labels the permit banner as Chester-specific", () => {
    expect(
      queryPermitBanner({ totalInRadius: 12, roofingInRadius: 0, openInRadius: 2 }),
    ).toMatch(/^Chester permit records/);
  });
});

describe("Chester demo query copy", () => {
  it("labels synthetic roof age and contractor signals", () => {
    const note = queryIntentNote("chester-demo", {
      total: 3130,
      distinct: 3130,
      smartGovUcc: 153,
      countyGisWell: 1235,
      countyGisSewage: 1036,
      countyGisAct247: 206,
      roofingClassified: 500,
      syntheticCount: 500,
      realCount: 2630,
    });
    expect(note.toLowerCase()).toMatch(/synthetic/);
    expect(note).toMatch(/3,130/);
    expect(note).toMatch(/42 of 73/);

    const roof = queryHowSections("chester-demo", "Chester (demo data)").find(
      (s) => s.title === "Roof age",
    );
    expect(roof?.body.toLowerCase()).toMatch(/synthetic_demo/);

    expect(
      queryPermitBanner({
        totalInRadius: 20,
        roofingInRadius: 5,
        openInRadius: 3,
        kind: "chester-demo",
      }),
    ).toMatch(/Chester demo permit/);
    expect(queryPermitSectionNote("chester-demo")).toMatch(/Synthetic demo/);
  });
});
