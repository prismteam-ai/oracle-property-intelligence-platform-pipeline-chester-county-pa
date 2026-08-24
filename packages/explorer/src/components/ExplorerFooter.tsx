import { routePath } from "@/nav";

export function ExplorerFooter() {
  return (
    <p>
      This explorer searches published files in your browser, not a live database. The{" "}
      <a href={routePath("mcp")}>MCP</a> uses this same source, and you can try some{" "}
      <a href={routePath("query")}>queries</a> live.
    </p>
  );
}
