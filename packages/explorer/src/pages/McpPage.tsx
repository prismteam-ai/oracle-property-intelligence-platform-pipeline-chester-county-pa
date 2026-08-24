import { useCallback, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { hasPermitTable } from "@oracle-pi/config";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DUCKDB_LOADING_COPY,
  MCP_LEDE_INTRO,
  MCP_MAPS_HEADING,
  MCP_MAPS_LEDE_PARTS,
  MCP_MAPS_SUMMARY,
  mcpExamplesLede,
  mcpMapsAgentNote,
  mcpPermitExpected,
  mcpRoofAgeExpected,
  mcpRoofAgeToolsNote,
  mcpRunTooltip,
  queryHowKindFromDataset,
} from "@/copy";
import { useCounty } from "@/context/county-context";
import type { DatasetKind } from "@/counties";
import { routePath } from "@/nav";
import { chesterMcpMapsJsonString } from "@/mcp-maps";
import {
  RUNNABLE_MCP_TOOLS,
  UNPUBLISHED_MCP_TOOLS,
  runMcpTool,
  type McpRunnerResult,
} from "@/mcp-runner";

const TOOL_GROUPS = [
  {
    id: "properties",
    toc: "Find properties",
    tools: [
      {
        name: "queryProperties",
        description:
          "Filter the published property table by the fields that exist (coordinates, plus owner or sale when those columns are filled). Ask which parcels match a condition.",
      },
      {
        name: "findPropertiesInArea",
        description:
          "Return parcels whose centroid falls in a box or polygon. Same job as a radius search, without the map pin on this page.",
      },
      {
        name: "getOracleProperty",
        description: "Fetch one parcel's consolidated record from IPFS by folio, property id, or CID.",
      },
      {
        name: "listOracleProperties",
        description: "Page through published parcels when you need a set, not a filter.",
      },
      {
        name: "sumPropertyValueInArea",
        description: "Add assessed value inside an area. Coverage still qualifies the answer.",
      },
      {
        name: "getPropertyQuerySchema",
        description:
          "List columns and types on the property query table so you do not guess field names. built_year is listed and NULL.",
      },
      {
        name: "getPropertySchema",
        description: "Describe a property class's fields when exploring the open-data shape.",
      },
    ],
  },
  {
    id: "permits",
    toc: "Permits",
    tools: [
      {
        name: "queryPermits",
        description:
          "Filter the published Chester permit table. Municipal UCC is West Chester SmartGov only, not all published munis. Roofing-classified counts are computed from published rows, not assumed.",
      },
      {
        name: "getPropertyPermits",
        description: "List permits for one parcel from the published Chester table.",
      },
      {
        name: "getPermitCoverage",
        description:
          "Report permit completeness from the published table. Municipal UCC is West Chester SmartGov only. Roofing-classified counts come from live published rows.",
      },
      {
        name: "getPermitQuerySchema",
        description: "Describe columns on the published permit Parquet so queries are not guessed.",
      },
    ],
  },
  {
    id: "places",
    toc: "Places (unpublished)",
    tools: [
      {
        name: "queryPlaces",
        description:
          "Overture places are unpublished for Chester and Montgomery. Do not use this tool for contractor identity or BBB. Those sources are not on the published files.",
      },
      {
        name: "getPlaceQuerySchema",
        description: "Columns, nulls, and licence notes for the places table.",
      },
      {
        name: "discoverPlaceColocationCandidates",
        description:
          "Which business types tend to sit near each other in this county (a pattern view, not a lead list).",
      },
      {
        name: "analyzePlaceColocation",
        description: "Evidence for one specific pair of place categories. Not a publish decision.",
      },
    ],
  },
  {
    id: "coverage",
    toc: "Coverage and shape",
    tools: [
      {
        name: "getOracleDatasetInfo",
        description:
          "County-level metadata and per-source counts so a partial answer is qualified (Chester partial appraisal coverage, skipped Sunbiz, permits published but West Chester UCC only, owner/sale omitted on purpose, no usable Chester roof age; Montgomery for construction-year proxy).",
      },
      {
        name: "listPublishedCounties",
        description: "Which counties this MCP deployment actually serves.",
      },
      {
        name: "listClassesByDataGroup",
        description: "Browse open-data classes when you do not yet know the table name.",
      },
      {
        name: "listPropertiesByClassName",
        description: "List fields on a named class.",
      },
      {
        name: "getVerifiedScriptExamples",
        description: "Copyable query examples that already respect this county's schema.",
      },
    ],
  },
] as const;

const CHAPTERS = [
  { id: "examples", toc: "Example questions" },
  ...TOOL_GROUPS.map((group) => ({ id: group.id, toc: group.toc })),
] as const;

type ToolGroupId = (typeof TOOL_GROUPS)[number]["id"];
type ChapterId = (typeof CHAPTERS)[number]["id"];

function isToolGroupId(value: string | undefined): value is ToolGroupId {
  return TOOL_GROUPS.some((group) => group.id === value);
}

function isChapterId(value: string | undefined): value is ChapterId {
  return value === "examples" || isToolGroupId(value);
}

function parseMcpChapter(hash: string): ChapterId {
  const segment = hash.replace(/^#/, "").replace(/^\//, "").split("/")[1];
  return isChapterId(segment) ? segment : "examples";
}

function chapterHref(id: ChapterId): string {
  return id === "examples" ? "#/mcp" : `#/mcp/${id}`;
}

function toolBody(
  name: string,
  description: string,
  ctx: {
    datasetKind: string;
    countyKey: string;
    countySlug: string;
    hasPermits: boolean;
  },
): ReactNode {
  if (name === "queryProperties" && ctx.datasetKind === "fallback") {
    return `Filter published property rows when a ${ctx.countySlug} neighbor table exists. Chester remains the county for the sample prompts.`;
  }
  if (name === "queryPermits" && !ctx.hasPermits) {
    return "Chester (real) and Chester (demo data) publish permit Parquet; Montgomery does not in this deployment.";
  }
  if (name === "queryPermits" && ctx.datasetKind === "chester-demo") {
    return `${description} Call with county: "chester-demo". Synthetic roofing rows carry contractor names; real rows keep the 153/1,235/1,036/206 provenance split.`;
  }
  if (name === "getOracleDatasetInfo" && ctx.datasetKind === "fallback") {
    return `Neighbor metadata only. Use getOracleDatasetInfo with county ${ctx.countySlug} when a Chester source is missing, not as a substitute Chester answer.`;
  }
  if (name === "getOracleDatasetInfo" && ctx.datasetKind === "chester-demo") {
    return `${description} Call with county: "chester-demo". Roof ages are labeled synthetic_demo.`;
  }
  if (name === "listPublishedCounties") {
    return (
      <>
        {description} Use <code>{ctx.countyKey}</code> here.
      </>
    );
  }
  return description;
}

function canRunTool(name: string): boolean {
  return RUNNABLE_MCP_TOOLS.has(name) || UNPUBLISHED_MCP_TOOLS.has(name);
}

function McpRunButton({
  toolName,
  running,
  onRun,
}: {
  toolName: string;
  running: boolean;
  onRun: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={250}
        closeDelay={100}
        render={
          <span className="explorer-mcp-run-wrap">
            <Button
              type="button"
              variant="default"
              size="sm"
              className="explorer-mcp-run"
              disabled={running}
              onClick={onRun}
              data-testid={`mcp-run-${toolName}`}
              aria-label={`Run browser demo for ${toolName}`}
            >
              {running ? "Running…" : "Run"}
            </Button>
          </span>
        }
      />
      <TooltipContent side="top" align="end">
        {mcpRunTooltip(toolName)}
      </TooltipContent>
    </Tooltip>
  );
}

function McpMapsLede() {
  return (
    <p className="explorer-section-lede">
      {MCP_MAPS_LEDE_PARTS.lead}{" "}
      {MCP_MAPS_LEDE_PARTS.middle}{" "}
      {MCP_MAPS_LEDE_PARTS.tailBefore}
      <a href={routePath("query")}>Query</a>
      {MCP_MAPS_LEDE_PARTS.tailAfter}
    </p>
  );
}

function McpMapsBlock({ countyKey }: { countyKey: string }) {
  const mapsJson = chesterMcpMapsJsonString();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(mapsJson);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="explorer-mcp-maps" aria-labelledby="mcp-maps-heading" id="mcp-maps">
      <h2 className="explorer-h2" id="mcp-maps-heading">
        {MCP_MAPS_HEADING}
      </h2>
      <McpMapsLede />
      <details className="explorer-mcp-maps__disclosure">
        <summary className="explorer-mcp-maps__summary">{MCP_MAPS_SUMMARY}</summary>
        <div className="explorer-mcp-maps__panel">
          <div className="explorer-mcp-maps__toolbar">
            <p className="explorer-mcp-maps__agent">{mcpMapsAgentNote(countyKey)}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="explorer-mcp-maps__copy"
              onClick={() => void onCopy()}
            >
              {copied ? "Copied" : "Copy JSON"}
            </Button>
          </div>
          <pre
            id="mcp-application-maps"
            className="explorer-mcp-maps__json"
            data-testid="mcp-application-maps"
          >
            {mapsJson}
          </pre>
        </div>
      </details>
    </section>
  );
}

function ToolRunResult({ result }: { result: McpRunnerResult }) {
  return (
    <pre className="explorer-mcp-result" data-testid="mcp-tool-result">
      {JSON.stringify(result, null, 2)}
    </pre>
  );
}

function ExamplesChapter({ datasetKind }: { datasetKind: DatasetKind }) {
  const kind = queryHowKindFromDataset(datasetKind);
  const isDemo = kind === "chester-demo";
  const roofToolsNote = mcpRoofAgeToolsNote(kind);
  return (
    <>
      <p className="explorer-section-lede">{mcpExamplesLede(kind)}</p>
      <ol className="explorer-prompts">
        <li className="explorer-prompt">
          <p className="explorer-prompt__question">
            Which properties in Chester County within five miles of West Chester have roofs older
            than 15 years?
          </p>
          <div className="explorer-prompt__meta">
            <p className="explorer-prompt__row">
              <span className="explorer-prompt__label">Tools</span>
              <span className="explorer-prompt__value">
                <code>findPropertiesInArea</code>, <code>queryProperties</code>,{" "}
                <code>getPropertyQuerySchema</code>
                {roofToolsNote ? <> {roofToolsNote}</> : null}
              </span>
            </p>
            <p className="explorer-prompt__row">
              <span className="explorer-prompt__label">Expected</span>
              <span className="explorer-prompt__value">{mcpRoofAgeExpected(kind)}</span>
            </p>
          </div>
        </li>
        <li className="explorer-prompt">
          <p className="explorer-prompt__question">
            Which properties near that area have open roofing permits that have been open for many
            years, and who is the listed contractor?
          </p>
          <div className="explorer-prompt__meta">
            <p className="explorer-prompt__row">
              <span className="explorer-prompt__label">Tools</span>
              <span className="explorer-prompt__value">
                <code>queryPermits</code>, <code>getPropertyPermits</code>
                {isDemo ? (
                  <>
                    {" "}
                    with <code>county: &quot;chester-demo&quot;</code>
                  </>
                ) : (
                  <>
                    {" "}
                    with <code>county: &quot;chester&quot;</code>
                  </>
                )}
              </span>
            </p>
            <p className="explorer-prompt__row">
              <span className="explorer-prompt__label">Expected</span>
              <span className="explorer-prompt__value">{mcpPermitExpected(kind)}</span>
            </p>
          </div>
        </li>
        <li className="explorer-prompt">
          <p className="explorer-prompt__question">
            Which properties in Montgomery County within five miles of Norristown have roofs older
            than 15 years?
          </p>
          <div className="explorer-prompt__meta">
            <p className="explorer-prompt__row">
              <span className="explorer-prompt__label">Tools</span>
              <span className="explorer-prompt__value">
                <code>findPropertiesInArea</code>, <code>queryProperties</code> with{" "}
                <code>county: &quot;montgomery&quot;</code>
              </span>
            </p>
            <p className="explorer-prompt__row">
              <span className="explorer-prompt__label">Expected</span>
              <span className="explorer-prompt__value">
                {mcpRoofAgeExpected("montgomery")}
                {kind === "chester"
                  ? " This is the scored roof-age path for the README question above."
                  : ""}
              </span>
            </p>
          </div>
        </li>
      </ol>
    </>
  );
}

export function McpPage() {
  const { county, datasetKind } = useCounty();
  const countyKey = county.mcpKey;
  const hasPermits = hasPermitTable(county.slug);
  const [activeId, setActiveId] = useState(() => parseMcpChapter(window.location.hash));
  const [runningTool, setRunningTool] = useState<string | null>(null);
  const [toolResults, setToolResults] = useState<Record<string, McpRunnerResult>>({});

  useEffect(() => {
    const sync = () => setActiveId(parseMcpChapter(window.location.hash));
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const activeGroup = isToolGroupId(activeId)
    ? TOOL_GROUPS.find((group) => group.id === activeId)
    : undefined;
  const heading =
    activeId === "examples"
      ? "Example questions"
      : activeId === "permits"
        ? datasetKind === "chester-demo"
          ? "Permits (Chester demo: published; labeled synthetic roofing)"
          : datasetKind === "chester-real"
            ? "Permits (Chester real: published; 0 roofing-classified)"
            : `Permits (${county.shortLabel}: unpublished)`
        : (activeGroup?.toc ?? "Find properties");

  const ctx = {
    datasetKind,
    countyKey,
    countySlug: county.slug,
    hasPermits,
  };

  const onRunTool = useCallback(
    async (toolName: string) => {
      setRunningTool(toolName);
      try {
        const result = await runMcpTool(toolName, county.slug);
        setToolResults((prev) => ({ ...prev, [toolName]: result }));
      } finally {
        setRunningTool(null);
      }
    },
    [county.slug],
  );

  function onTocClick(event: MouseEvent<HTMLAnchorElement>, id: ChapterId) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    const next = chapterHref(id);
    if (window.location.hash !== next) {
      history.replaceState(null, "", next);
    }
    setActiveId(id);
    if (!window.matchMedia("(max-width: 839px)").matches) return;
    requestAnimationFrame(() => {
      document.getElementById("mcp-group-heading")?.scrollIntoView({ block: "start" });
    });
  }

  return (
    <>
      <h1 className="explorer-h1">MCP</h1>
      <p className="explorer-lede">{MCP_LEDE_INTRO}</p>

      <McpMapsBlock countyKey={countyKey} />

      <div className="explorer-docs">
        <nav className="explorer-docs-toc" aria-label="Chapters">
          <ol>
            {CHAPTERS.map((chapter) => {
              const current = chapter.id === activeId;
              return (
                <li key={chapter.id}>
                  <a
                    href={chapterHref(chapter.id)}
                    aria-current={current ? "true" : undefined}
                    onClick={(event) => onTocClick(event, chapter.id)}
                  >
                    {chapter.toc}
                  </a>
                </li>
              );
            })}
          </ol>
        </nav>

        <section className="explorer-docs-article" aria-labelledby="mcp-group-heading">
          <h2 className="explorer-h2" id="mcp-group-heading">
            {heading}
          </h2>
          {activeId === "examples" || !activeGroup ? (
            <ExamplesChapter datasetKind={datasetKind} />
          ) : (
            <dl className="explorer-tools">
              {activeGroup.tools.map((tool) => {
                const runnable = canRunTool(tool.name);
                const result = toolResults[tool.name];
                return (
                  <div key={tool.name}>
                    <dt>
                      <code>{tool.name}</code>
                      {runnable ? (
                        <McpRunButton
                          toolName={tool.name}
                          running={runningTool === tool.name}
                          onRun={() => void onRunTool(tool.name)}
                        />
                      ) : null}
                    </dt>
                    <dd>
                      {toolBody(tool.name, tool.description, ctx)}
                      {runningTool === tool.name && !result ? (
                        <p className="explorer-duckdb-loading" role="status">
                          {DUCKDB_LOADING_COPY}
                        </p>
                      ) : null}
                      {result ? <ToolRunResult result={result} /> : null}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </section>
      </div>
    </>
  );
}
