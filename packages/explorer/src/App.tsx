import { useEffect, useState } from "react";
import { ExplorerHeader, ExplorerView } from "@/components/ExplorerHeader";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CountyProvider } from "@/context/county-context";
import { ExplorerFooter } from "@/components/ExplorerFooter";
import { parseRoute, routePath, type RouteId } from "@/nav";
import { DataSourcePage } from "@/pages/DataSourcePage";
import { McpPage } from "@/pages/McpPage";
import { QueryPage } from "@/pages/QueryPage";

function useHashRoute(): RouteId {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));

  useEffect(() => {
    const onHashChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return route;
}

function ExplorerApp() {
  const route = useHashRoute();

  const navigate = (id: RouteId) => {
    const next = routePath(id);
    if (window.location.hash !== next) {
      window.location.hash = next.replace(/^#/, "");
    }
  };

  useEffect(() => {
    const current = window.location.hash;
    const parsed = parseRoute(current);
    const canonical = routePath(parsed);
    if (!current || current === "#" || current === "#/") {
      window.location.replace(canonical);
    }
  }, []);

  return (
    <TooltipProvider delay={300}>
      <div className="explorer-shell">
        <a className="explorer-skip" href="#view-ingest">
          Skip to data sources
        </a>
        <ExplorerHeader route={route} onNavigate={navigate} />
        <main className="explorer-main">
          <ExplorerView id="ingest" route={route}>
            <DataSourcePage />
          </ExplorerView>
          <ExplorerView id="query" route={route}>
            <QueryPage />
          </ExplorerView>
          <ExplorerView id="mcp" route={route}>
            <McpPage />
          </ExplorerView>
        </main>
        <footer className="explorer-foot">
          <ExplorerFooter />
        </footer>
      </div>
    </TooltipProvider>
  );
}

export function App() {
  return (
    <CountyProvider>
      <ExplorerApp />
    </CountyProvider>
  );
}
