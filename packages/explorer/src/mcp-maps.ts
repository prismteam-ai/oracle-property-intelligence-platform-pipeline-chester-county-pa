import { chesterConfig, chesterDemoConfig } from "@oracle-pi/config";

/** Parse `chester → https://…` lines from config into map values. */
export function parseMcpMapEntry(entry: string): string {
  const arrow = entry.indexOf("→");
  if (arrow === -1) return entry.trim();
  return entry.slice(arrow + 1).trim();
}

/** Copyable JSON for Donphan / @elephant-xyz/mcp application maps (real + demo). */
export function chesterMcpMapsJson(): Record<string, Record<string, string>> {
  const real = chesterConfig.mcp.maps;
  const demo = chesterDemoConfig.mcp.maps;
  return {
    PROPERTY_QUERY_TABLE_MAP: {
      chester: parseMcpMapEntry(real.PROPERTY_QUERY_TABLE_MAP),
      "chester-demo": parseMcpMapEntry(demo.PROPERTY_QUERY_TABLE_MAP),
    },
    PERMIT_QUERY_TABLE_MAP: {
      chester: parseMcpMapEntry(real.PERMIT_QUERY_TABLE_MAP),
      "chester-demo": parseMcpMapEntry(demo.PERMIT_QUERY_TABLE_MAP),
    },
    DATASET_COVERAGE_MAP: {
      chester: parseMcpMapEntry(real.DATASET_COVERAGE_MAP),
    },
    ORACLE_OPEN_DATA_IPNS_MAP: {
      chester: parseMcpMapEntry(real.ORACLE_OPEN_DATA_IPNS_MAP),
    },
  };
}

export function chesterMcpMapsJsonString(): string {
  return JSON.stringify(chesterMcpMapsJson(), null, 2);
}
