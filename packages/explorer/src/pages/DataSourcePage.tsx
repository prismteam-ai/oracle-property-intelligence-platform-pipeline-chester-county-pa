import { useEffect, useState } from "react";
import {
  chesterConfig,
  chesterDemoConfig,
  getDatasetCoverageUrl,
  montgomeryConfig,
} from "@oracle-pi/config";
import { StatusChip } from "@/components/StatusChip";
import { StatCardValue } from "@/components/StatCardValue";
import { PageError } from "@/components/PageShell";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCounty } from "@/context/county-context";
import { CHESTER_DEMO_UI_BADGE, MISSING, dataSourceLede, queryHowKindFromDataset } from "@/copy";
import { fetchJson } from "@/ipns-fetch";
import { formatResolveProvenance, type ResolveResult } from "@/ipns-resolve";
import { coverageRowsWithLiveCounts } from "@/published-counts";
import { folioDisplay, usePublishedCounts } from "@/use-published-counts";
import { useResolvedTableUrls } from "@/use-resolved-table-urls";

const PANELS = [
  { id: "coverage", label: "Coverage" },
  { id: "history", label: "History" },
  { id: "artifacts", label: "Artifacts" },
  { id: "constraints", label: "Constraints" },
] as const;

type RunSource = {
  source: string;
  countySlug: string;
  newCount?: number;
  status?: string;
};

type Run = {
  runId: string;
  startedAt?: string;
  finishedAt?: string;
  windowKind?: string;
  sources?: RunSource[];
  limitations?: string[];
};

type RunHistory = {
  runs?: Run[];
};

type DatasetCoverageRow = {
  source?: string;
  ingestedCount?: number;
  ingested_count?: number;
};

type DatasetCoverageSnapshot = {
  exportedAt?: string;
  datasets?: DatasetCoverageRow[];
};

type ArtifactRow = {
  name: string;
  url: string | null;
  status: "published" | "unpublished";
  provenance?: ResolveResult | null;
};

function appraisalIngestedFromCoverage(data: DatasetCoverageSnapshot): number | null {
  const row = data.datasets?.find((d) => d.source === "appraisal");
  return row?.ingestedCount ?? row?.ingested_count ?? null;
}

function formatFinished(iso?: string): string {
  if (!iso) return MISSING;
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function formatClock(iso?: string, includeDate = false): string {
  if (!iso) return MISSING;
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return includeDate
      ? date.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : date.toLocaleString(undefined, { timeStyle: "short" });
  } catch {
    return iso;
  }
}

function spansLocalDays(startedAt?: string, finishedAt?: string): boolean {
  if (!startedAt || !finishedAt) return false;
  const start = new Date(startedAt);
  const end = new Date(finishedAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
  return start.toDateString() !== end.toDateString();
}

function formatElapsed(startedAt?: string, finishedAt?: string): string | null {
  if (!startedAt || !finishedAt) return null;
  const start = Date.parse(startedAt);
  const end = Date.parse(finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const totalMin = Math.round((end - start) / 60_000);
  if (totalMin < 1) return "<1min";
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  if (hours === 0) return `${minutes}min`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}min`;
}

function windowDate(iso?: string): string {
  if (!iso) return MISSING;
  try {
    return new Date(iso).toISOString().slice(0, 10);
  } catch {
    return iso;
  }
}

function sourceSummary(run: Run): string {
  const names = (run.sources ?? []).map((s) => s.source).filter(Boolean);
  return names.length ? names.join(", ") : MISSING;
}

function folioSummary(run: Run): string {
  const appraisal = (run.sources ?? []).find((s) =>
    s.source.toLowerCase().includes("appraisal"),
  );
  if (appraisal?.newCount != null) return appraisal.newCount.toLocaleString();
  return MISSING;
}

function buildCoverageRows(
  slug: "chester" | "chester-demo" | "montgomery" | "other",
  countsState: ReturnType<typeof usePublishedCounts>,
) {
  const loading = countsState.status === "loading";
  const counts = countsState.status === "ok" ? countsState.counts : null;
  return coverageRowsWithLiveCounts(slug, counts, loading);
}

export function DataSourcePage() {
  const { county, datasetKind } = useCounty();
  const isDemo = datasetKind === "chester-demo";
  const isChesterReal = datasetKind === "chester-real";
  const isMontgomery = datasetKind === "montgomery";
  const howKind = queryHowKindFromDataset(datasetKind);
  const config = isDemo ? chesterDemoConfig : chesterConfig;
  const coverageSlug = isDemo
    ? "chester-demo"
    : isChesterReal
      ? "chester"
      : isMontgomery
        ? "montgomery"
        : "other";

  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error"; detail: string }
    | { status: "ok"; runs: Run[]; runCount: number }
  >({ status: "loading" });

  useEffect(() => {
    // Run history is only published for real Chester.
    if (!isChesterReal) {
      setState({ status: "ok", runs: [], runCount: 0 });
      return;
    }

    let cancelled = false;
    void (async () => {
      setState({ status: "loading" });
      const result = await fetchJson<RunHistory>(chesterConfig.ipns.runHistoryUrl);
      if (cancelled) return;
      if (!result.ok) {
        setState({ status: "error", detail: result.error });
        return;
      }
      const runs = result.data.runs ?? [];
      setState({ status: "ok", runs, runCount: runs.length });
    })();

    return () => {
      cancelled = true;
    };
  }, [isChesterReal, county.slug]);

  const countsEnabled = isDemo || isChesterReal || isMontgomery;
  const countsState = usePublishedCounts(county.slug, countsEnabled);
  const resolvedTables = useResolvedTableUrls(county.slug, countsEnabled);

  const [coverageState, setCoverageState] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "error" }
    | { status: "ok"; snapshot: DatasetCoverageSnapshot; exportedAt?: string }
  >({ status: "idle" });

  useEffect(() => {
    if (!countsEnabled) {
      setCoverageState({ status: "idle" });
      return;
    }

    const coverageUrl = getDatasetCoverageUrl(county.slug);
    if (!coverageUrl) {
      setCoverageState({ status: "idle" });
      return;
    }

    let cancelled = false;
    setCoverageState({ status: "loading" });
    void (async () => {
      const result = await fetchJson<DatasetCoverageSnapshot>(coverageUrl);
      if (cancelled) return;
      if (!result.ok) {
        setCoverageState({ status: "error" });
        return;
      }
      setCoverageState({
        status: "ok",
        snapshot: result.data,
        exportedAt: result.data.exportedAt,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [countsEnabled, county.slug]);

  const coverageAppraisalCount =
    coverageState.status === "ok" ? appraisalIngestedFromCoverage(coverageState.snapshot) : null;

  const shortcutMunis = isMontgomery
    ? montgomeryConfig.ingest.publishedMunicipalities.map((m) => m.name).join(", ")
    : config.ingest.publishedMunicipalities.map((m) => m.name).join(", ");
  const configMuniCount = isMontgomery
    ? montgomeryConfig.ingest.municipalityCovered
    : (config.ingest.municipalityCovered ?? config.ingest.publishedMunicipalities.length);
  const muniTotal = isMontgomery ? montgomeryConfig.ingest.municipalityTotal : 73;
  const liveMuniCount =
    (isDemo || isChesterReal) &&
    countsState.status === "ok" &&
    countsState.counts.property?.municipalities != null
      ? countsState.counts.property.municipalities
      : null;
  const muniCountDisplay =
    isDemo || isChesterReal || isMontgomery ? (liveMuniCount ?? configMuniCount) : null;
  const folioCountDisplay =
    isDemo || isChesterReal || isMontgomery
      ? countsState.status === "ok" && countsState.counts.property
        ? countsState.counts.property.total.toLocaleString("en-US")
        : coverageAppraisalCount != null
          ? coverageAppraisalCount.toLocaleString("en-US")
          : folioDisplay(countsState)
      : MISSING;

  const tableFreshness =
    resolvedTables.status === "ok"
      ? [
          resolvedTables.urls.query
            ? `Property table: ${formatResolveProvenance(resolvedTables.urls.query)}`
            : null,
          resolvedTables.urls.permit
            ? `Permit table: ${formatResolveProvenance(resolvedTables.urls.permit)}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  const resolved = resolvedTables.status === "ok" ? resolvedTables.urls : null;

  const ingestLede = dataSourceLede(howKind, county.shortLabel);

  const geoText = isDemo
    ? `Map shortcuts include ${shortcutMunis}. ${chesterDemoConfig.labeling.coverageDisclaimer} Roof ages are labeled synthetic_demo. ${CHESTER_DEMO_UI_BADGE}`
    : isChesterReal
      ? `Map shortcuts include ${shortcutMunis}. Published coverage is ${muniCountDisplay ?? configMuniCount} of ${muniTotal} municipalities. If a source is missing, try Montgomery, then Delaware, then Bucks. Those rows stay on their own files.`
      : isMontgomery
        ? `${shortcutMunis}. ${muniCountDisplay ?? configMuniCount} of ${muniTotal} municipalities. Roof-age neighbor. Never blended into Chester files.`
        : "Used per source when Chester appraisal or coordinates are unavailable. Rows stay on neighbor files and are never blended into Chester.";

  const coverageTable = buildCoverageRows(coverageSlug, countsState);

  const montgomeryArtifacts: ArtifactRow[] = [
    {
      name: montgomeryConfig.ipns.queryTableName,
      url: resolved?.query?.url ?? montgomeryConfig.ipns.queryTableUrl,
      status: "published",
      provenance: resolved?.query,
    },
    {
      name: montgomeryConfig.ipns.datasetCoverageName,
      url: montgomeryConfig.ipns.datasetCoverageUrl,
      status: "published",
    },
    {
      name: montgomeryConfig.ipns.openDataName,
      url: montgomeryConfig.ipns.openDataUrl,
      status: "published",
    },
    {
      name: "oracle-geo-index-montgomery",
      url: montgomeryConfig.ipns.geoIndexUrl,
      status: "published",
    },
    {
      name: montgomeryConfig.ipns.permitTableName,
      url: montgomeryConfig.ipns.permitTableUrl,
      status: "unpublished",
    },
  ];

  const demoArtifacts: ArtifactRow[] = [
    {
      name: chesterDemoConfig.ipns.queryTableName,
      url: resolved?.query?.url ?? chesterDemoConfig.ipns.queryTableUrl,
      status: "published",
      provenance: resolved?.query,
    },
    {
      name: chesterDemoConfig.ipns.permitTableName,
      url: resolved?.permit?.url ?? chesterDemoConfig.ipns.permitTableUrl,
      status: "published",
      provenance: resolved?.permit,
    },
    {
      name: "chester-demo-contractor-roster",
      url: chesterDemoConfig.ipns.contractorRosterUrl,
      status: "published",
    },
    {
      name: "chester-demo-rag-corpus",
      url: chesterDemoConfig.ipns.ragCorpusUrl,
      status: "published",
    },
  ];

  const realArtifacts: ArtifactRow[] = [
    {
      name: chesterConfig.ipns.queryTableName,
      url: resolved?.query?.url ?? chesterConfig.ipns.queryTableUrl,
      status: "published",
      provenance: resolved?.query,
    },
    {
      name: chesterConfig.ipns.datasetCoverageName,
      url: chesterConfig.ipns.datasetCoverageUrl,
      status: "published",
    },
    { name: chesterConfig.ipns.runHistoryName, url: chesterConfig.ipns.runHistoryUrl, status: "published" },
    { name: chesterConfig.ipns.openDataName, url: chesterConfig.ipns.openDataUrl, status: "published" },
    { name: "oracle-geo-index-chester", url: chesterConfig.ipns.geoIndexUrl, status: "published" },
    {
      name: chesterConfig.ipns.permitTableName,
      url: resolved?.permit?.url ?? chesterConfig.ipns.permitTableUrl,
      status: chesterConfig.ipns.permitTableUrl ? "published" : "unpublished",
      provenance: resolved?.permit,
    },
  ];

  const artifacts: ArtifactRow[] = isDemo
    ? demoArtifacts
    : isChesterReal
      ? realArtifacts
      : isMontgomery
        ? montgomeryArtifacts
        : [
            {
              name: `oracle-query-table-${county.slug}`,
              url: null,
              status: "unpublished",
            },
            {
              name: "Fallback rows only (no dedicated explorer ingest)",
              url: null,
              status: "unpublished",
            },
          ];

  const windowCount = isChesterReal && state.status === "ok" ? state.runCount : 0;

  const foliosLoading =
    (isDemo || isChesterReal || isMontgomery) &&
    countsEnabled &&
    countsState.status !== "ok" &&
    countsState.status !== "error";

  const ingestWindowsLoading = isChesterReal && state.status === "loading";

  return (
    <>
      <h1 className="explorer-h1">Data Source</h1>
      <p className="explorer-lede">{ingestLede}</p>
      {tableFreshness ? (
        <p className="explorer-section-lede text-sm text-muted-foreground">{tableFreshness}</p>
      ) : null}
      {coverageState.status === "ok" && coverageState.exportedAt ? (
        <p className="explorer-section-lede text-sm text-muted-foreground">
          Coverage snapshot exported {formatFinished(coverageState.exportedAt)}
        </p>
      ) : null}

      <div className="explorer-stat-grid" aria-busy={foliosLoading || ingestWindowsLoading}>
        <div className="explorer-stat-card">
          <StatCardValue loading={foliosLoading} loadingLabel="Loading folio count">
            {isDemo || isChesterReal || isMontgomery ? folioCountDisplay : MISSING}
          </StatCardValue>
          <p className="explorer-stat-card__label">folios</p>
        </div>
        <div className="explorer-stat-card">
          <StatCardValue loading={foliosLoading} loadingLabel="Loading municipality count">
            {isDemo || isChesterReal || isMontgomery
              ? `${muniCountDisplay ?? configMuniCount}/${muniTotal}`
              : MISSING}
          </StatCardValue>
          <p className="explorer-stat-card__label">municipalities</p>
        </div>
        <div className="explorer-stat-card">
          <StatCardValue
            loading={ingestWindowsLoading}
            loadingLabel="Loading ingest windows"
          >
            {windowCount}
          </StatCardValue>
          <p className="explorer-stat-card__label">ingest windows</p>
        </div>
        <div className="explorer-stat-card">
          <StatCardValue>Idle</StatCardValue>
          <p className="explorer-stat-card__label">compute status</p>
        </div>
      </div>

      <Tabs defaultValue="coverage" className="explorer-panels gap-4">
        <TabsList
          variant="line"
          className="explorer-panels__list h-auto w-full justify-start gap-5 overflow-x-auto rounded-none border-b border-border bg-transparent p-0"
          aria-label="Data source panels"
        >
          {PANELS.map((panel) => (
            <TabsTrigger
              key={panel.id}
              value={panel.id}
              className="explorer-panels__tab after:hidden h-auto flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 py-[0.4rem] text-[0.8125rem] font-medium text-muted-foreground shadow-none data-active:border-primary data-active:bg-transparent data-active:text-primary data-active:shadow-none"
            >
              {panel.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="coverage" className="explorer-panels__panel">
          <div className="explorer-table-wrap">
            <table className="explorer-table explorer-table--coverage">
              <caption className="sr-only">Source coverage</caption>
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">Rows</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {coverageTable.map((row) => (
                  <tr key={row.source}>
                    <th scope="row">
                      {row.source}
                      {row.note ? (
                        <span className="explorer-coverage-note">{row.note}</span>
                      ) : null}
                    </th>
                    <td className="explorer-coverage-rows">{row.rows}</td>
                    <td>
                      <StatusChip variant={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <aside className="explorer-geo" role="note">
            <p>{geoText}</p>
          </aside>
        </TabsContent>

        <TabsContent value="history" className="explorer-panels__panel">
          {state.status === "error" ? (
            <PageError title="Run history" detail={state.detail} />
          ) : state.status === "loading" && isChesterReal ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : isChesterReal && state.status === "ok" && state.runs.length > 0 ? (
            <div className="explorer-table-wrap">
              <table className="explorer-table explorer-table--responsive">
                <caption className="sr-only">Run history</caption>
                <thead>
                  <tr>
                    <th scope="col">Window</th>
                    <th scope="col">Sources</th>
                    <th scope="col">Folios</th>
                    <th scope="col">Started</th>
                    <th scope="col">Finished</th>
                  </tr>
                </thead>
                <tbody>
                  {state.runs.map((run) => {
                    const elapsed = formatElapsed(run.startedAt, run.finishedAt);
                    const splitDays = spansLocalDays(run.startedAt, run.finishedAt);
                    return (
                      <tr key={run.runId}>
                        <td data-label="Window">
                          <span className="explorer-window">
                            {windowDate(run.finishedAt)}
                            {elapsed ? (
                              <span className="explorer-window__elapsed">({elapsed})</span>
                            ) : null}
                          </span>
                        </td>
                        <td data-label="Sources">{sourceSummary(run)}</td>
                        <td data-label="Folios">{folioSummary(run)}</td>
                        <td
                          data-label="Started"
                          title={run.startedAt ? formatFinished(run.startedAt) : undefined}
                        >
                          {formatClock(run.startedAt, splitDays)}
                        </td>
                        <td
                          data-label="Finished"
                          title={run.finishedAt ? formatFinished(run.finishedAt) : undefined}
                        >
                          {formatClock(run.finishedAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="explorer-section-lede">
              {isChesterReal
                ? state.status === "loading"
                  ? "Loading ingest windows from published run history…"
                  : "No runs in published history yet (need at least two ingest windows)."
                : isDemo
                  ? "Chester (demo data) is derived from the real Chester publish path. Ingest windows live on Chester (real) run history."
                  : isMontgomery
                    ? "Montgomery year-built lives on its own files. Chester run history is the ingest story; these rows are not merged."
                    : "No separate ingest windows in this deployment. Neighbors are per source only."}
            </p>
          )}
        </TabsContent>

        <TabsContent value="artifacts" className="explorer-panels__panel">
          <p className="explorer-section-lede">
            Public IPNS names for the files Query and MCP read. After publish, Oracle query compute
            stays off.
          </p>
          <ul className="explorer-artifacts">
            {artifacts.map((a) => (
              <li key={a.name}>
                {a.url ? (
                  <a href={a.url} className="font-mono text-xs">
                    {a.name}
                  </a>
                ) : (
                  <span className="dead font-mono text-xs">{a.name}</span>
                )}
                {a.provenance ? (
                  <span className="explorer-coverage-note">
                    {formatResolveProvenance(a.provenance)}
                  </span>
                ) : null}
                <StatusChip
                  variant={a.status === "published" ? "published" : "unpublished"}
                />
              </li>
            ))}
          </ul>
        </TabsContent>

        <TabsContent value="constraints" className="explorer-panels__panel">
          <section className="explorer-limits" aria-label="Constraints and limitations">
            <ul className="explorer-limits__list">
              {isMontgomery ? (
                <>
                  <li>
                    <StatusChip variant="published" />
                    <code>built_year</code> live (about 93%). Roof age uses PASDA YEAR_BUILT
                    as a construction-year proxy, not last reroof
                  </li>
                  <li>
                    <StatusChip variant="unpublished" />
                    Permits unpublished on Montgomery
                  </li>
                  <li>
                    <StatusChip variant="fallback" />
                    Not the primary Chester county
                  </li>
                </>
              ) : isDemo ? (
                <>
                  <li>
                    <StatusChip variant="published" />
                    Permit records published
                    {countsState.status === "ok" && countsState.counts.permits ? (
                      <>
                        : {countsState.counts.permits.total.toLocaleString()} rows (
                        {countsState.counts.permits.realCount?.toLocaleString() ?? "…"} real +{" "}
                        {countsState.counts.permits.syntheticCount?.toLocaleString() ?? "…"}{" "}
                        synthetic roofing). Real provenance stays 153/1,235/1,036/206.{" "}
                        {countsState.counts.permits.roofingClassified} roofing-classified.
                      </>
                    ) : countsState.status === "loading" ? (
                      <>…</>
                    ) : (
                      <> (3,130 rows: 2,630 real + 500 synthetic)</>
                    )}
                  </li>
                  <li>
                    <StatusChip variant="published" />
                    <code>built_year</code> fills are labeled <code>synthetic_demo</code> — not
                    Chester County GIS facts. {CHESTER_DEMO_UI_BADGE}
                  </li>
                  <li>
                    <StatusChip variant="null" />
                    Owner / mailing / deed synthesis out of scope. Coverage remains 42 of 73
                    municipalities.
                  </li>
                </>
              ) : isChesterReal ? (
                <>
                  <li>
                    <StatusChip variant="published" />
                    Permit records published
                    {countsState.status === "ok" && countsState.counts.permits ? (
                      <>
                        : {countsState.counts.permits.total.toLocaleString()} rows (
                        {countsState.counts.permits.smartGovUcc} West Chester SmartGov UCC;{" "}
                        {countsState.counts.permits.countyGisWell} well;{" "}
                        {countsState.counts.permits.countyGisSewage} sewage;{" "}
                        {countsState.counts.permits.countyGisAct247} Act 247). Municipal UCC is
                        West Chester only. {countsState.counts.permits.roofingClassified}{" "}
                        roofing-classified.
                      </>
                    ) : countsState.status === "loading" ? (
                      <>…</>
                    ) : (
                      <> (live count from published Parquet)</>
                    )}
                  </li>
                  <li>
                    <StatusChip variant="null" />
                    <code>built_year</code> is NULL (Chester GIS has no year-built).{" "}
                    <code>last_sale_date</code> and <code>owner_name</code> are omitted on
                    purpose on the published table.
                  </li>
                </>
              ) : (
                <li>
                  <StatusChip variant="unpublished" />
                  No published query or permit table for this county in the explorer
                </li>
              )}
              <li>
                <StatusChip variant="skipped" />
                Sunbiz skipped (Pennsylvania, not Florida)
              </li>
              <li>
                <StatusChip variant="idle" />
                Ingest database paused. Query uses public files
              </li>
            </ul>
          </section>
        </TabsContent>
      </Tabs>
    </>
  );
}
