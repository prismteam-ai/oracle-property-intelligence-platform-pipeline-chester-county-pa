import { describe, expect, it } from "vitest";
import { chesterMcpMapsJson, parseMcpMapEntry } from "./mcp-maps.ts";

describe("mcp-maps", () => {
  it("parses chester map entries", () => {
    expect(parseMcpMapEntry("chester → https://example.com/foo")).toBe("https://example.com/foo");
  });

  it("builds Chester MCP maps JSON with immutable property and permit URLs", () => {
    const maps = chesterMcpMapsJson();
    expect(maps.PROPERTY_QUERY_TABLE_MAP.chester).toContain("QmZcSkDKh3rYMdR4vEzguHf3TKemNQCwyJeZGC7cZPqbtv");
    expect(maps.PERMIT_QUERY_TABLE_MAP.chester).toContain("QmTqH6JYjQEMbGPCxrR4YiVE9cK1Ewa7jZHH8yoGnJT8Xu");
    expect(maps.DATASET_COVERAGE_MAP.chester).toContain("k51qzi5uqu5di450jpo3vm2zmr0mz0klsws7yak2fvkrgs6csyu9hra0dv41pa");
    expect(maps.PROPERTY_QUERY_TABLE_MAP["chester-demo"]).toContain(
      "QmY6FuumFtHJQoMCnBPDTSthQtCbt4d3EuiVZ6ZNnDy448",
    );
    expect(maps.PERMIT_QUERY_TABLE_MAP["chester-demo"]).toContain(
      "QmPHfCkeedrsmEEaNLPtDEPPTw2kxprojXjJTybSrr4RoY",
    );
    expect(maps.DATASET_COVERAGE_MAP["chester-demo"]).toBeUndefined();
    expect(maps.ORACLE_OPEN_DATA_IPNS_MAP["chester-demo"]).toBeUndefined();
  });
});
