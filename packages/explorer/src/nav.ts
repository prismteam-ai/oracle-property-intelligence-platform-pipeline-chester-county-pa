export type RouteId = "ingest" | "query" | "mcp";

export const ROUTES: { id: RouteId; path: string; label: string }[] = [
  { id: "ingest", path: "#/ingest", label: "Data Source" },
  { id: "query", path: "#/query", label: "Query" },
  { id: "mcp", path: "#/mcp", label: "MCP" },
];

const LEGACY_ROUTE_MAP: Record<string, RouteId> = {
  runs: "ingest",
  coverage: "ingest",
  artifacts: "ingest",
  leads: "query",
  permits: "query",
  duckdb: "query",
};

export function parseRoute(hash: string): RouteId {
  const path = hash.replace(/^#/, "") || "/ingest";
  const normalized = path.replace(/^\//, "").split("/")[0] || "ingest";

  const direct = ROUTES.find((r) => r.id === normalized)?.id;
  if (direct) return direct;

  const legacy = LEGACY_ROUTE_MAP[normalized];
  if (legacy) return legacy;

  const byPath = ROUTES.find((r) => r.path === `#${path}` || r.path === hash)?.id;
  if (byPath) return byPath;

  if (path === "/" || path === "") return "ingest";
  return "ingest";
}

export function routePath(id: RouteId): string {
  return ROUTES.find((r) => r.id === id)?.path ?? "#/ingest";
}
