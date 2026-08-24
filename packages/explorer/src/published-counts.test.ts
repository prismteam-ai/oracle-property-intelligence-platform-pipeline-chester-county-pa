import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  coverageRowsWithLiveCounts,
  MUNICIPALITY_COUNT_SQL,
  fetchPropertyCounts,
} from "./published-counts.ts";

vi.mock("@/duckdb-client", () => ({
  queryParquet: vi.fn(),
}));

vi.mock("@/published-table-urls", () => ({
  getResolvedQueryTableUrl: vi.fn(),
  getResolvedPermitTableUrl: vi.fn(),
}));

import { queryParquet } from "@/duckdb-client";
import { getResolvedQueryTableUrl } from "@/published-table-urls";

const mockQueryParquet = vi.mocked(queryParquet);
const mockGetResolvedQueryTableUrl = vi.mocked(getResolvedQueryTableUrl);

describe("coverageRowsWithLiveCounts", () => {
  it("shows ellipsis while loading", () => {
    const rows = coverageRowsWithLiveCounts("chester", null, true);
    const appraisal = rows.find((r) => r.source === "Appraisal");
    const permits = rows.find((r) => r.source === "Permit records");
    expect(appraisal?.rows).toBe("…");
    expect(permits?.rows).toBe("…");
  });

  it("replaces appraisal and permit rows with live counts", () => {
    const rows = coverageRowsWithLiveCounts(
      "chester",
      {
        property: { total: 87274, geocoded: 84086, municipalities: 42 },
        permits: {
          total: 2630,
          distinct: 2630,
          smartGovUcc: 153,
          countyGisWell: 1235,
          countyGisSewage: 1036,
          countyGisAct247: 206,
          roofingClassified: 0,
        },
      },
      false,
    );
    expect(rows.find((r) => r.source === "Appraisal")?.rows).toBe("87,274");
    expect(rows.find((r) => r.source === "Permit records")?.rows).toBe("2,630");
    expect(rows.find((r) => r.source === "Roofing-classified permits")?.rows).toBe("0");
  });
});

describe("fetchPropertyCounts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("queries published parquet instead of config stats", async () => {
    const liveUrl =
      "https://ipfs.filebase.io/ipfs/QmZSKVuV2FwZdDXG7MKMdhWJyWjYX52XNq5b6nFFeRUiDB";
    mockGetResolvedQueryTableUrl.mockResolvedValue(liveUrl);
    mockQueryParquet
      .mockResolvedValueOnce({ rows: [{ n: 87274 }], columns: ["n"] })
      .mockResolvedValueOnce({ rows: [{ n: 84086 }], columns: ["n"] })
      .mockResolvedValueOnce({ rows: [{ n: 42 }], columns: ["n"] });
    const counts = await fetchPropertyCounts("chester");
    expect(counts?.total).toBe(87274);
    expect(counts?.geocoded).toBe(84086);
    expect(counts?.municipalities).toBe(42);
    expect(mockGetResolvedQueryTableUrl).toHaveBeenCalledWith("chester");
    expect(mockQueryParquet.mock.calls[0]?.[0]).toBe(liveUrl);
    expect(mockQueryParquet.mock.calls[0]?.[1]).toMatch(/count\(\*\)/i);
    expect(mockQueryParquet.mock.calls[2]?.[1]).toBe(MUNICIPALITY_COUNT_SQL);
  });

  it("returns null municipalities when the muni count query fails", async () => {
    const liveUrl = "https://ipfs.filebase.io/ipfs/QmLive";
    mockGetResolvedQueryTableUrl.mockResolvedValue(liveUrl);
    mockQueryParquet
      .mockResolvedValueOnce({ rows: [{ n: 100 }], columns: ["n"] })
      .mockResolvedValueOnce({ rows: [{ n: 90 }], columns: ["n"] })
      .mockRejectedValueOnce(new Error("no request_identifier"));
    const counts = await fetchPropertyCounts("chester");
    expect(counts?.total).toBe(100);
    expect(counts?.municipalities).toBeNull();
  });

  it("does not query municipality count for Montgomery", async () => {
    const liveUrl = "https://ipfs.filebase.io/ipns/k51montgomery";
    mockGetResolvedQueryTableUrl.mockResolvedValue(liveUrl);
    mockQueryParquet
      .mockResolvedValueOnce({ rows: [{ n: 26444 }], columns: ["n"] })
      .mockResolvedValueOnce({ rows: [{ n: 24587 }], columns: ["n"] });
    const counts = await fetchPropertyCounts("montgomery");
    expect(counts?.municipalities).toBeNull();
    expect(mockQueryParquet).toHaveBeenCalledTimes(2);
  });
});
