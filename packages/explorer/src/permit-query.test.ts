import { describe, expect, it } from "vitest";
import {
  buildParcelCountSql,
  buildPermitListCountSql,
  buildPermitListSql,
  buildPropertyQuerySql,
  classifyPermitSource,
  isPermitOpen,
  isRoofingClassified,
  permitOpenDurationLabel,
  permitSourceClassLabel,
  propertyTableSchemaForSlug,
  QUERY_PAGE_SIZE,
  requiredPropertyColumns,
} from "./permit-query.ts";

describe("permit-query helpers", () => {
  it("classifies the four-way Chester permit provenance", () => {
    expect(classifyPermitSource("chester_energov_well:053075")).toBe("countyGisWell");
    expect(classifyPermitSource("chester_energov_sewage:R38753")).toBe("countyGisSewage");
    expect(classifyPermitSource("chester_energov_act247:foo")).toBe("countyGisAct247");
    expect(classifyPermitSource("C-24-0078")).toBe("smartGovUcc");
    expect(permitSourceClassLabel("smartGovUcc")).toMatch(/West Chester SmartGov/);
  });

  it("classifies synthetic demo roofing permits", () => {
    expect(classifyPermitSource("SYNTHETIC-CHESTER-001")).toBe("syntheticDemo");
    expect(classifyPermitSource("C-24-0078", "chester_synthetic_demo")).toBe("syntheticDemo");
    expect(permitSourceClassLabel("syntheticDemo")).toMatch(/Synthetic demo/);
  });

  it("includes demo columns only when requested", () => {
    const real = buildPermitListSql(39.96, -75.6, 5, { openOnly: false, longOpenYears: null });
    expect(real).not.toMatch(/contractor_name/);
    expect(real).not.toMatch(/source_system/);
    const demo = buildPermitListSql(
      39.96,
      -75.6,
      5,
      { openOnly: false, longOpenYears: null },
      undefined,
      { includeDemoColumns: true },
    );
    expect(demo).toMatch(/contractor_name/);
    expect(demo).toMatch(/source_system/);
    expect(demo).toMatch(/syntheticDemo/);
  });

  it("detects roofing keywords without over-matching", () => {
    expect(
      isRoofingClassified({ improvement_type: "Commercial Addition-Alteration-Repair" }),
    ).toBe(false);
    expect(isRoofingClassified({ improvement_type: "Roof replacement" })).toBe(true);
    expect(isRoofingClassified({ description: "reroof shingles" })).toBe(true);
  });

  it("treats closed and none as not open", () => {
    expect(isPermitOpen("Closed")).toBe(false);
    expect(isPermitOpen("Open")).toBe(true);
    expect(isPermitOpen("Issued")).toBe(true);
  });

  it("formats open duration from issue date when opened_date is null", () => {
    const label = permitOpenDurationLabel(
      {
        improvement_status: "Issued",
        opened_date: null,
        permit_issue_date: "2018-01-15",
      },
      new Date("2026-08-23"),
    );
    expect(label).toMatch(/^open · \d+y$/);
  });
});

describe("permit-query SQL builders", () => {
  it("paginates property queries with LIMIT and OFFSET", () => {
    const sql = buildPropertyQuerySql(39.96, -75.6, 5, "", false, {
      limit: QUERY_PAGE_SIZE,
      offset: 80,
    });
    expect(sql).toMatch(/LIMIT 40 OFFSET 80/);
  });

  it("builds parcel count SQL", () => {
    const sql = buildParcelCountSql(39.96, -75.6, 5, "");
    expect(sql).toMatch(/count\(\*\)::INTEGER AS total/);
    expect(sql).toMatch(/FROM filtered_parcels/);
  });

  it("paginates permit list and builds filtered count SQL", () => {
    const listSql = buildPermitListSql(
      39.96,
      -75.6,
      5,
      { openOnly: true, longOpenYears: null },
      { limit: 20, offset: 40 },
    );
    expect(listSql).toMatch(/LIMIT 20 OFFSET 40/);

    const countSql = buildPermitListCountSql(39.96, -75.6, 5, {
      openOnly: true,
      longOpenYears: 5,
    });
    expect(countSql).toMatch(/count\(\*\)::INTEGER AS total/);
    expect(countSql).toMatch(/date_diff/);
  });

  it("maps chester-demo slug to demo-slim schema", () => {
    expect(propertyTableSchemaForSlug("chester-demo")).toBe("demo-slim");
    expect(propertyTableSchemaForSlug("chester")).toBe("full");
    expect(requiredPropertyColumns("demo-slim")).toContain("request_identifier");
    expect(requiredPropertyColumns("demo-slim")).not.toContain("parcel_identifier");
  });

  it("aliases request_identifier for demo-slim property SQL", () => {
    const sql = buildPropertyQuerySql(
      39.96,
      -75.6,
      5,
      "",
      true,
      { limit: 40, offset: 0 },
      { propertySchema: "demo-slim" },
    );
    expect(sql).toMatch(/request_identifier\s+AS\s+parcel_identifier/);
    expect(sql).toMatch(/CAST\(NULL AS VARCHAR\) AS address_street/);
    expect(sql).not.toMatch(/^\s*parcel_identifier,/m);
    // Join still uses unified parcel_identifier alias on both sides
    expect(sql).toMatch(/p\.parcel_identifier = fp\.parcel_identifier/);
  });

  it("keeps full schema parcel_identifier for real Chester", () => {
    const sql = buildPropertyQuerySql(39.96, -75.6, 5, "", false, undefined, {
      propertySchema: "full",
    });
    expect(sql).toMatch(/parcel_identifier,/);
    expect(sql).not.toMatch(/request_identifier/);
    expect(sql).toMatch(/address_street,/);
  });
});
