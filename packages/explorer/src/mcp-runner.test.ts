import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/duckdb-client", () => ({
  queryParquet: vi.fn(),
}));

vi.mock("@/published-counts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./published-counts.ts")>();
  return {
    ...actual,
    fetchPropertyCounts: vi.fn(),
    fetchPermitCounts: vi.fn(),
  };
});

vi.mock("@/published-table-urls", () => ({
  resolveCountyTableUrls: vi.fn(),
}));

import { fetchPermitCounts, fetchPropertyCounts } from "@/published-counts";
import { resolveCountyTableUrls } from "@/published-table-urls";
import { queryParquet } from "@/duckdb-client";
import {
  runFindPropertiesInArea,
  runGetOracleDatasetInfo,
  runListPublishedCounties,
  runQueryPermits,
} from "./mcp-runner.ts";

const mockQueryParquet = vi.mocked(queryParquet);
const mockFetchProperty = vi.mocked(fetchPropertyCounts);
const mockFetchPermit = vi.mocked(fetchPermitCounts);
const mockResolveCountyTableUrls = vi.mocked(resolveCountyTableUrls);

describe("mcp-runner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveCountyTableUrls.mockResolvedValue({
      query: {
        url: "https://ipfs.filebase.io/ipfs/QmZSKVuV2FwZdDXG7MKMdhWJyWjYX52XNq5b6nFFeRUiDB",
        mode: "pinned",
        cid: "QmZSKVuV2FwZdDXG7MKMdhWJyWjYX52XNq5b6nFFeRUiDB",
        ipnsKey: "k51test",
      },
      permit: {
        url: "https://ipfs.filebase.io/ipfs/QmTqH6JYjQEMbGPCxrR4YiVE9cK1Ewa7jZHH8yoGnJT8Xu",
        mode: "pinned",
        cid: "QmTqH6JYjQEMbGPCxrR4YiVE9cK1Ewa7jZHH8yoGnJT8Xu",
        ipnsKey: "k51permit",
      },
    });
  });

  it("listPublishedCounties returns explorer-served counties", async () => {
    const result = await runListPublishedCounties();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.result).toMatchObject({
        counties: expect.arrayContaining([
          expect.objectContaining({ slug: "chester-demo" }),
          expect.objectContaining({ slug: "chester" }),
          expect.objectContaining({ slug: "montgomery" }),
        ]),
      });
      const counties = (result.result as { counties: { slug: string; note: string }[] }).counties;
      expect(counties[0]?.slug).toBe("chester");
      expect(counties.find((c) => c.slug === "montgomery")?.note).toMatch(/montgomery/);
    }
  });

  it("getOracleDatasetInfo uses live property and permit counts", async () => {
    mockFetchProperty.mockResolvedValue({ total: 87274, geocoded: 84086, municipalities: 42 });
    mockFetchPermit.mockResolvedValue({
      total: 2630,
      distinct: 2630,
      smartGovUcc: 153,
      countyGisWell: 1235,
      countyGisSewage: 1036,
      countyGisAct247: 206,
      roofingClassified: 0,
    });

    const result = await runGetOracleDatasetInfo("chester");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.result).toMatchObject({
        counts: { properties: 87274, permits: 2630 },
        permitProvenance: { roofingClassified: 0 },
      });
    }
    expect(mockFetchProperty).toHaveBeenCalledWith("chester");
    expect(mockFetchPermit).toHaveBeenCalledWith("chester");
  });

  it("getOracleDatasetInfo on chester-demo reports synthetic honesty", async () => {
    mockFetchProperty.mockResolvedValue({ total: 87274, geocoded: 84086, municipalities: 42 });
    mockFetchPermit.mockResolvedValue({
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
    mockResolveCountyTableUrls.mockResolvedValue({
      query: {
        url: "https://ipfs.filebase.io/ipfs/QmY6FuumFtHJQoMCnBPDTSthQtCbt4d3EuiVZ6ZNnDy448",
        mode: "pinned",
        cid: "QmY6FuumFtHJQoMCnBPDTSthQtCbt4d3EuiVZ6ZNnDy448",
        ipnsKey: "k51demo",
      },
      permit: {
        url: "https://ipfs.filebase.io/ipfs/QmPHfCkeedrsmEEaNLPtDEPPTw2kxprojXjJTybSrr4RoY",
        mode: "pinned",
        cid: "QmPHfCkeedrsmEEaNLPtDEPPTw2kxprojXjJTybSrr4RoY",
        ipnsKey: "k51demopermit",
      },
    });

    const result = await runGetOracleDatasetInfo("chester-demo");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.result).toMatchObject({
        county: "chester-demo",
        counts: { properties: 87274, permits: 3130, permitSynthetic: 500 },
      });
    }
  });

  it("queryPermits on montgomery returns unpublished", async () => {
    const result = await runQueryPermits("montgomery");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe("unpublished");
    }
    expect(mockFetchPermit).not.toHaveBeenCalled();
  });

  it("findPropertiesInArea uses demo-slim columns for chester-demo", async () => {
    mockResolveCountyTableUrls.mockResolvedValue({
      query: {
        url: "https://ipfs.filebase.io/ipfs/QmY6FuumFtHJQoMCnBPDTSthQtCbt4d3EuiVZ6ZNnDy448",
        mode: "pinned",
        cid: "QmY6FuumFtHJQoMCnBPDTSthQtCbt4d3EuiVZ6ZNnDy448",
        ipnsKey: "k51demo",
      },
      permit: null,
    });
    mockQueryParquet.mockResolvedValue({ rows: [], columns: [] });

    const result = await runFindPropertiesInArea("chester-demo");
    expect(result.ok).toBe(true);
    expect(mockQueryParquet).toHaveBeenCalledOnce();
    const sql = mockQueryParquet.mock.calls[0]?.[1] ?? "";
    expect(sql).toMatch(/request_identifier\s+AS\s+parcel_identifier/);
    expect(sql).not.toMatch(/^\s*parcel_identifier,/m);
  });
});
