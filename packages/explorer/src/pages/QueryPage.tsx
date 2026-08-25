import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  chesterConfig,
  chesterDemoConfig,
  getPermitTableUrl,
  getQueryTableUrl,
  hasPermitTable,
  hasQueryTable,
  montgomeryConfig,
  roofAgeIsLive,
} from "@oracle-pi/config";
import { StatusChip } from "@/components/StatusChip";
import { PageError } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CenterMapDialog } from "@/components/CenterMapDialog";
import { QueryHowToDialog } from "@/components/QueryHowToDialog";
import { QueryOutputSkeleton } from "@/components/QueryOutputSkeleton";
import { QueryResultsPagination } from "@/components/QueryResultsPagination";
import { MUNI_CATALOG } from "@/counties";
import {
  CHESTER_DEMO_UI_BADGE,
  MISSING,
  QUERY_HOW_LABEL,
  QUERY_IDLE,
  queryHowKindFromDataset,
  queryIntentNote,
  queryLede,
  queryPermitBanner,
  queryPermitCellNote,
  queryPermitSectionNote,
  queryResultsTableCaption,
  roofAgeMetricNote,
} from "@/copy";
import { useCounty } from "@/context/county-context";
import {
  loadContractorRoster,
  lookupContractorBbb,
  type ContractorRoster,
} from "@/contractor-roster";
import { queryParquet, queryParquetsBatch } from "@/duckdb-client";
import { formatResolveProvenance } from "@/ipns-resolve";
import { formatSaleDate } from "@/format";
import { useResolvedTableUrls } from "@/use-resolved-table-urls";
import { usePublishedCounts } from "@/use-published-counts";
import {
  buildParcelCountSql,
  buildPermitListCountSql,
  buildPermitListSql,
  buildPermitStatsSql,
  buildPropertyQuerySql,
  isPermitOpen,
  permitOpenDurationLabel,
  permitSourceClassLabel,
  propertyTableSchemaForSlug,
  QUERY_PAGE_SIZE,
  type PermitSourceClass,
  type PropertyTableSchema,
} from "@/permit-query";

function formatCoord(n: number): string {
  return n.toFixed(4);
}

function roofAgeYears(builtYear: unknown): number | null {
  const y = typeof builtYear === "number" ? builtYear : Number(builtYear);
  if (!Number.isFinite(y) || y <= 0) return null;
  return new Date().getFullYear() - y;
}

type QueryRow = Record<string, unknown>;

type PermitStats = {
  totalInRadius: number;
  roofingInRadius: number;
  openInRadius: number;
};

type QueryContext = {
  lat: number;
  lng: number;
  radius: number;
  roofClause: string;
  withPermitJoin: boolean;
  permitFilters: { openOnly: boolean; longOpenYears: number | null };
};

export function QueryPage() {
  const { county, datasetKind } = useCounty();
  const isDemo = datasetKind === "chester-demo";
  const canQuery = hasQueryTable(county.slug);
  const roofLive = roofAgeIsLive(county.slug);
  const permitsPublished = hasPermitTable(county.slug);
  const resolvedTables = useResolvedTableUrls(
    county.slug,
    canQuery || permitsPublished,
  );
  const publishedCounts = usePublishedCounts(county.slug, permitsPublished);
  const permitUrl = getPermitTableUrl(county.slug);
  /** Pinned config URL keeps the full query-table schema; live IPNS may be a slim export. */
  const url = getQueryTableUrl(county.slug);
  const tableProvenance =
    resolvedTables.status === "ok"
      ? [
          resolvedTables.urls.query
            ? `properties: ${formatResolveProvenance(resolvedTables.urls.query)}`
            : null,
          resolvedTables.urls.permit
            ? `permits: ${formatResolveProvenance(resolvedTables.urls.permit)}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  const chesterPermitCounts =
    publishedCounts.status === "ok" ? publishedCounts.counts.permits : null;
  const countyDemo =
    county.slug === "montgomery"
      ? montgomeryConfig.demo
      : county.slug === "chester-demo"
        ? chesterDemoConfig.demo
        : chesterConfig.demo;
  const demo = countyDemo;
  const roofYears = countyDemo.roofAgeYears;
  const longOpenYears =
    "longOpenYears" in countyDemo && typeof countyDemo.longOpenYears === "number"
      ? countyDemo.longOpenYears
      : chesterConfig.demo.longOpenYears;

  const defaultCenter = useMemo(
    () => ({
      label: countyDemo.center.name,
      lat: countyDemo.center.latitude,
      lng: countyDemo.center.longitude,
    }),
    [countyDemo.center],
  );

  const [center, setCenter] = useState(defaultCenter);
  const [radius, setRadius] = useState(String(demo.radiusMiles));
  const [roofAgeFilter, setRoofAgeFilter] = useState(roofLive);
  const [openPermitsFilter, setOpenPermitsFilter] = useState(false);
  const [longOpenPermitsFilter, setLongOpenPermitsFilter] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [mapDraft, setMapDraft] = useState(center);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [hasRun, setHasRun] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<QueryRow[]>([]);
  const [permitRows, setPermitRows] = useState<QueryRow[]>([]);
  const [permitStats, setPermitStats] = useState<PermitStats | null>(null);
  const [parcelPage, setParcelPage] = useState(1);
  const [parcelTotal, setParcelTotal] = useState(0);
  const [permitPage, setPermitPage] = useState(1);
  const [permitListTotal, setPermitListTotal] = useState(0);
  const [parcelPageLoading, setParcelPageLoading] = useState(false);
  const [permitPageLoading, setPermitPageLoading] = useState(false);
  const [tableRowCount, setTableRowCount] = useState<number | null>(null);
  const [contractorRoster, setContractorRoster] = useState<ContractorRoster | null>(null);
  const typeaheadRef = useRef<HTMLDivElement>(null);
  const queryContextRef = useRef<QueryContext | null>(null);

  const munis = MUNI_CATALOG[county.slug];
  const howKind = queryHowKindFromDataset(datasetKind);
  const propertySchema: PropertyTableSchema = propertyTableSchemaForSlug(county.slug);

  useEffect(() => {
    if (!permitsPublished || !permitUrl) {
      setTableRowCount(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const result = await queryParquet(
          permitUrl,
          "SELECT count(*) AS n FROM read_parquet({{parquet}})",
        );
        if (!cancelled) {
          setTableRowCount(Number(result.rows[0]?.n ?? 0));
        }
      } catch {
        if (!cancelled) setTableRowCount(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [permitsPublished, permitUrl]);

  useEffect(() => {
    if (!isDemo) {
      setContractorRoster(null);
      return;
    }
    let cancelled = false;
    void loadContractorRoster().then((roster) => {
      if (!cancelled) setContractorRoster(roster);
    });
    return () => {
      cancelled = true;
    };
  }, [isDemo]);

  useEffect(() => {
    if (canQuery) {
      setCenter(defaultCenter);
    } else {
      const fallback = munis[0];
      if (fallback) {
        setCenter({ label: fallback.label, lat: fallback.lat, lng: fallback.lng });
      }
    }
    setRoofAgeFilter(roofLive);
    setOpenPermitsFilter(false);
    setLongOpenPermitsFilter(false);
    setHasRun(false);
    setRows([]);
    setPermitRows([]);
    setPermitStats(null);
    setParcelPage(1);
    setParcelTotal(0);
    setPermitPage(1);
    setPermitListTotal(0);
    queryContextRef.current = null;
    setError(null);
  }, [county.slug, canQuery, roofLive, defaultCenter, munis]);

  const syncCenter = useCallback(
    (point: { label: string; lat: number; lng: number }) => {
      setCenter(point);
    },
    [],
  );

  const filteredMunis = useMemo(() => {
    const needle = center.label.trim().toLowerCase();
    return munis.filter((m) => {
      if (!needle) return true;
      return `${m.name} ${m.label}`.toLowerCase().includes(needle);
    });
  }, [center.label, munis]);

  const buildRoofClause = useCallback(() => {
    return roofLive && roofAgeFilter
      ? `AND built_year IS NOT NULL
         AND TRY_CAST(built_year AS INTEGER) > 0
         AND (year(CURRENT_DATE) - TRY_CAST(built_year AS INTEGER)) >= ${roofYears}`
      : "";
  }, [roofLive, roofAgeFilter, roofYears]);

  const permitFilters = useMemo(
    () => ({
      openOnly: openPermitsFilter || longOpenPermitsFilter,
      longOpenYears: longOpenPermitsFilter ? longOpenYears : null,
    }),
    [openPermitsFilter, longOpenPermitsFilter, longOpenYears],
  );

  const fetchParcelPage = useCallback(
    async (page: number) => {
      const ctx = queryContextRef.current;
      if (!ctx || !url) return;
      setParcelPageLoading(true);
      try {
        const offset = (page - 1) * QUERY_PAGE_SIZE;
        const propertySql = buildPropertyQuerySql(
          ctx.lat,
          ctx.lng,
          ctx.radius,
          ctx.roofClause,
          ctx.withPermitJoin,
          { limit: QUERY_PAGE_SIZE, offset },
          { propertySchema },
        );
        const files = ctx.withPermitJoin && permitUrl
          ? [
              { url, placeholder: "{{properties}}" },
              { url: permitUrl, placeholder: "{{permits}}" },
            ]
          : [{ url, placeholder: "{{properties}}" }];
        const [propertyResult] = await queryParquetsBatch(files, [propertySql]);
        setRows(propertyResult.rows);
        setParcelPage(page);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setParcelPageLoading(false);
      }
    },
    [url, permitUrl, propertySchema],
  );

  const fetchPermitPage = useCallback(
    async (page: number) => {
      const ctx = queryContextRef.current;
      if (!ctx || !ctx.withPermitJoin || !permitUrl || !url) return;
      setPermitPageLoading(true);
      try {
        const offset = (page - 1) * QUERY_PAGE_SIZE;
        const permitSql = buildPermitListSql(
          ctx.lat,
          ctx.lng,
          ctx.radius,
          ctx.permitFilters,
          { limit: QUERY_PAGE_SIZE, offset },
          { includeDemoColumns: isDemo, propertySchema },
        );
        const files = [
          { url, placeholder: "{{properties}}" },
          { url: permitUrl, placeholder: "{{permits}}" },
        ];
        const [permitResult] = await queryParquetsBatch(files, [permitSql]);
        setPermitRows(permitResult.rows);
        setPermitPage(page);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setPermitPageLoading(false);
      }
    },
    [url, permitUrl, isDemo, propertySchema],
  );

  const runQuery = async () => {
    if (!canQuery || !url) {
      setHasRun(true);
      setRows([]);
      setPermitRows([]);
      setPermitStats(null);
      setParcelPage(1);
      setParcelTotal(0);
      setPermitPage(1);
      setPermitListTotal(0);
      queryContextRef.current = null;
      setError(null);
      return;
    }

    const latN = center.lat;
    const lngN = center.lng;
    const radiusN = Number(radius);
    if (!Number.isFinite(latN) || !Number.isFinite(lngN) || !Number.isFinite(radiusN)) {
      setError("Latitude, longitude, and radius must be valid numbers.");
      return;
    }

    const roofClause = buildRoofClause();
    const withPermitJoin = Boolean(permitsPublished && permitUrl);
    const ctx: QueryContext = {
      lat: latN,
      lng: lngN,
      radius: radiusN,
      roofClause,
      withPermitJoin,
      permitFilters,
    };

    setParcelPage(1);
    setPermitPage(1);
    setLoading(true);
    setError(null);
    try {
      if (withPermitJoin && permitUrl) {
        const files = [
          { url, placeholder: "{{properties}}" },
          { url: permitUrl, placeholder: "{{permits}}" },
        ];
        const propertySql = buildPropertyQuerySql(
          latN,
          lngN,
          radiusN,
          roofClause,
          true,
          { limit: QUERY_PAGE_SIZE, offset: 0 },
          { propertySchema },
        );
        const parcelCountSql = buildParcelCountSql(
          latN,
          lngN,
          radiusN,
          roofClause,
          { propertySchema },
        );
        const statsSql = buildPermitStatsSql(latN, lngN, radiusN, { propertySchema });
        const permitSql = buildPermitListSql(latN, lngN, radiusN, permitFilters, {
          limit: QUERY_PAGE_SIZE,
          offset: 0,
        }, { includeDemoColumns: isDemo, propertySchema });
        const permitCountSql = buildPermitListCountSql(
          latN,
          lngN,
          radiusN,
          permitFilters,
          { propertySchema },
        );
        const [
          propertyResult,
          parcelCountResult,
          statsResult,
          permitResult,
          permitCountResult,
        ] = await queryParquetsBatch(files, [
          propertySql,
          parcelCountSql,
          statsSql,
          permitSql,
          permitCountSql,
        ]);
        setRows(propertyResult.rows);
        setParcelTotal(Number(parcelCountResult.rows[0]?.total ?? 0));
        const statsRow = statsResult.rows[0];
        setPermitStats({
          totalInRadius: Number(statsRow?.total_in_radius ?? 0),
          roofingInRadius: Number(statsRow?.roofing_in_radius ?? 0),
          openInRadius: Number(statsRow?.open_in_radius ?? 0),
        });
        setPermitRows(permitResult.rows);
        setPermitListTotal(Number(permitCountResult.rows[0]?.total ?? 0));
      } else {
        const propertySql = buildPropertyQuerySql(
          latN,
          lngN,
          radiusN,
          roofClause,
          false,
          { limit: QUERY_PAGE_SIZE, offset: 0 },
          { propertySchema },
        );
        const parcelCountSql = buildParcelCountSql(
          latN,
          lngN,
          radiusN,
          roofClause,
          { propertySchema },
        );
        const [propertyResult, parcelCountResult] = await queryParquetsBatch(
          [{ url, placeholder: "{{properties}}" }],
          [propertySql, parcelCountSql],
        );
        setRows(propertyResult.rows);
        setParcelTotal(Number(parcelCountResult.rows[0]?.total ?? 0));
        setPermitRows([]);
        setPermitStats(null);
        setPermitListTotal(0);
      }
      queryContextRef.current = ctx;
      setHasRun(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setHasRun(true);
    } finally {
      setLoading(false);
    }
  };

  const lede = queryLede({
    kind: howKind,
    centerName: countyDemo.center.name,
    radiusMiles: countyDemo.radiusMiles,
    roofYears,
    countyName: county.shortLabel,
  });

  return (
    <>
      <div className="explorer-pagehead">
        <h1 className="explorer-h1">Query</h1>
        <button
          type="button"
          className="explorer-how"
          aria-haspopup="dialog"
          aria-expanded={howOpen}
          onClick={() => setHowOpen(true)}
        >
          {QUERY_HOW_LABEL}
        </button>
      </div>
      <p className="explorer-lede">{lede}</p>

      <div className="explorer-query-workspace">
        <div className="explorer-query-form">
          <div className="explorer-query-place-block">
            <div className="explorer-query-bar">
            <label className="explorer-query-place">
              <span className="sr-only">Place</span>
              <div className="explorer-typeahead" ref={typeaheadRef}>
                <Input
                  value={center.label}
                  onChange={(e) => {
                    setCenter((c) => ({ ...c, label: e.target.value }));
                    setSuggestionsOpen(true);
                  }}
                  onFocus={() => setSuggestionsOpen(true)}
                  onBlur={() => setTimeout(() => setSuggestionsOpen(false), 150)}
                  autoComplete="off"
                  disabled={!canQuery}
                  placeholder="Place"
                  aria-label="Query center"
                  aria-autocomplete="list"
                  aria-expanded={suggestionsOpen}
                />
                {suggestionsOpen && canQuery && filteredMunis.length > 0 ? (
                  <ul className="explorer-typeahead__list" role="listbox">
                    {filteredMunis.map((m) => (
                      <li key={m.name}>
                        <button
                          type="button"
                          className="explorer-typeahead__option w-full text-left"
                          role="option"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            syncCenter({ label: m.label, lat: m.lat, lng: m.lng });
                            setSuggestionsOpen(false);
                          }}
                        >
                          {m.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </label>
            <button
              type="button"
              className="explorer-map-open"
              disabled={!canQuery}
              onClick={() => {
                setMapDraft(center);
                setMapOpen(true);
              }}
            >
              Map
            </button>
            <label className="explorer-query-radius">
              <Input
                type="number"
                value={radius}
                onChange={(e) => setRadius(e.target.value)}
                min={1}
                max={50}
                disabled={!canQuery}
                aria-label="Radius in miles"
              />
              <span>mi</span>
            </label>
          </div>
          <p className="explorer-center-hint">
            {formatCoord(center.lat)}, {formatCoord(center.lng)}
          </p>
          </div>

          <div className="explorer-query-limits-block">
          <div className="explorer-query-limits">
            {roofLive ? (
              <label className="explorer-query-check">
                <input
                  type="checkbox"
                  checked={roofAgeFilter}
                  onChange={(e) => setRoofAgeFilter(e.target.checked)}
                  disabled={!canQuery}
                />
                roofs ≥ {roofYears}y
              </label>
            ) : (
              <span className="explorer-filter--unavailable">
                roofs ≥ {demo.roofAgeYears}y
                <span className="explorer-na">{MISSING}</span>
              </span>
            )}
            {permitsPublished ? (
              <>
                <label className="explorer-query-check">
                  <input
                    type="checkbox"
                    checked={openPermitsFilter}
                    onChange={(e) => {
                      setOpenPermitsFilter(e.target.checked);
                      if (!e.target.checked) setLongOpenPermitsFilter(false);
                    }}
                    disabled={!canQuery}
                  />
                  open permits
                </label>
                <label className="explorer-query-check">
                  <input
                    type="checkbox"
                    checked={longOpenPermitsFilter}
                    onChange={(e) => {
                      setLongOpenPermitsFilter(e.target.checked);
                      if (e.target.checked) setOpenPermitsFilter(true);
                    }}
                    disabled={!canQuery}
                  />
                  open ≥ {longOpenYears}y
                </label>
              </>
            ) : (
              <span className="explorer-filter--unavailable">
                permits
                <StatusChip variant="unpublished" />
              </span>
            )}
            <span className="explorer-filter--unavailable">
              tenure
              <span className="explorer-na">{MISSING}</span>
            </span>
            <span className="explorer-filter--unavailable">
              owner location
              <span className="explorer-na">{MISSING}</span>
            </span>
          </div>
          {tableProvenance ? (
            <p className="explorer-section-lede text-xs text-muted-foreground">{tableProvenance}</p>
          ) : null}
          {!(hasRun && canQuery && !error && rows.length > 0) ? (
            <p className="explorer-intent-inline">
              {queryIntentNote(howKind, permitsPublished ? chesterPermitCounts : null)}
              {permitsPublished && tableRowCount != null
                ? ` Published permit table: ${tableRowCount.toLocaleString()} rows.`
                : ""}
              {isDemo ? ` ${CHESTER_DEMO_UI_BADGE}` : ""}
            </p>
          ) : null}
          </div>
        </div>

        <div className="explorer-query-action">
          <p className="explorer-query-idle" hidden={loading || hasRun}>{QUERY_IDLE}</p>
          <Button
            type="button"
            className="explorer-query-run ms-auto shrink-0"
            onClick={() => void runQuery()}
            disabled={loading || (canQuery && resolvedTables.status === "loading")}
          >
            {loading ? "Running…" : "Run query"}
          </Button>
        </div>

        {loading || hasRun ? (
          <div
            className="explorer-query-output"
            aria-busy={loading}
            aria-live={loading ? "polite" : undefined}
          >
            {loading ? (
              <QueryOutputSkeleton />
            ) : !canQuery ? (
              <div>
                <p className="explorer-query-output__count">0 matches</p>
                <p className="text-sm text-muted-foreground">
                  This county has no published query table in this explorer. Montgomery is the
                  neighbor with year-built. Delaware and Bucks stay listed until they have their
                  own public files.
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  <StatusChip variant="fallback" /> Neighbor rows never mix into Chester files.
                </p>
              </div>
            ) : error ? (
              <PageError title="Query failed" detail={error} url={url ?? undefined} />
            ) : (
              <>
                <p className="explorer-query-output__count">
                  {parcelTotal.toLocaleString("en-US")} parcel
                  {parcelTotal === 1 ? "" : "s"} in radius
                  {roofLive && roofAgeFilter
                    ? ` · roof age from built_year (${roofAgeMetricNote(howKind)})`
                    : ""}
                </p>
                {permitStats ? (
                  <p className="explorer-query-output__count explorer-query-output__count--permits">
                    {queryPermitBanner({ ...permitStats, kind: howKind })}
                  </p>
                ) : null}
                {parcelTotal === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No parcels in this radius on the published files. That is not the same as
                    zero permit records on parcels outside this circle.
                  </p>
                ) : (
                  <div className="explorer-table-wrap explorer-table-wrap--results">
                    <div className="explorer-table-scroll">
                      <table
                        className="explorer-table explorer-table--results explorer-table--parcels"
                        aria-busy={parcelPageLoading}
                      >
                        <caption className="sr-only">
                          {queryResultsTableCaption(howKind, county.shortLabel)}
                        </caption>
                        <colgroup>
                          <col className="explorer-col-prop" />
                          <col className="explorer-col-roof" />
                          <col className="explorer-col-sale" />
                          <col className="explorer-col-permits" />
                        </colgroup>
                        <thead>
                          <tr>
                            <th scope="col">Property</th>
                            <th scope="col">Roof</th>
                            <th scope="col">Last sale</th>
                            <th scope="col">Permits</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row, i) => {
                            const street = String(row.address_street ?? "");
                            const city = String(row.address_city ?? "")
                              .replace(/,\s*PA$/i, "")
                              .trim();
                            const parcel = String(row.parcel_identifier ?? "");
                            const miles =
                              row.miles != null ? `${Number(row.miles).toFixed(1)} mi` : null;
                            const rlat =
                              row.latitude != null ? Number(row.latitude).toFixed(4) : null;
                            const rlng =
                              row.longitude != null ? Number(row.longitude).toFixed(4) : null;
                            const coords = rlat && rlng ? `${rlat}, ${rlng}` : null;
                            const age = roofLive ? roofAgeYears(row.built_year) : null;
                            const sale = formatSaleDate(row.last_sale_date);
                            const owner = String(row.owner_name ?? "").trim();
                            const meta = [miles, parcel || null, coords].filter(Boolean).join(" · ");
                            const permitCount = Number(row.permit_count ?? 0);
                            const roofingCount = Number(row.roofing_count ?? 0);
                            return (
                              <tr key={`${parcel}-${i}`}>
                                <th
                                  scope="row"
                                  className="explorer-prop-cell"
                                  title={coords ?? undefined}
                                >
                                  <strong>
                                    {street || parcel}
                                    {city ? `, ${city}` : ""}
                                  </strong>
                                  {meta ? (
                                    <span className="explorer-prop-cell__meta">{meta}</span>
                                  ) : null}
                                </th>
                                <td data-label="Roof" className="explorer-metric">
                                  {age != null ? (
                                    <>
                                      <span className="tabular-nums">{age}y</span>
                                      <span className="explorer-metric__note">
                                        {String(row.built_year)} {roofAgeMetricNote(howKind)}
                                      </span>
                                    </>
                                  ) : (
                                    <span className="explorer-na">{MISSING}</span>
                                  )}
                                </td>
                                <td
                                  data-label="Last sale"
                                  className="explorer-metric"
                                  title={owner || undefined}
                                >
                                  {sale ? (
                                    <span className="tabular-nums">{sale}</span>
                                  ) : (
                                    <span className="explorer-na">{MISSING}</span>
                                  )}
                                </td>
                                <td data-label="Permits" className="explorer-metric">
                                  <span className="tabular-nums">
                                    {queryPermitCellNote(howKind, {
                                      total: permitCount,
                                      roofing: roofingCount,
                                    })}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <QueryResultsPagination
                      page={parcelPage}
                      pageSize={QUERY_PAGE_SIZE}
                      total={parcelTotal}
                      onPageChange={(p) => void fetchParcelPage(p)}
                      disabled={parcelPageLoading}
                      label="Parcel results pagination"
                    />
                  </div>
                )}

                {permitsPublished && permitStats ? (
                  <section className="explorer-query-permits mt-4" aria-labelledby="permit-results-heading">
                    <h2 id="permit-results-heading" className="explorer-h2">
                      Permit records in radius
                    </h2>
                    <p className="text-sm text-muted-foreground">{queryPermitSectionNote(howKind)}</p>
                    {permitListTotal === 0 ? (
                      <p className="text-sm text-muted-foreground mt-2">
                        {openPermitsFilter || longOpenPermitsFilter
                          ? "No permit rows match the open/long-open filters in this radius."
                          : "No permit rows join to parcels in this radius."}
                      </p>
                    ) : (
                      <div className="explorer-table-wrap explorer-table-wrap--results mt-2">
                        <div className="explorer-table-scroll">
                          <table
                            className="explorer-table explorer-table--results explorer-table--permits"
                            aria-busy={permitPageLoading}
                          >
                            <caption className="sr-only">
                              Permit records joined to parcels in the search radius
                            </caption>
                            <colgroup>
                              <col className="explorer-col-permit" />
                              <col className="explorer-col-property" />
                              <col className="explorer-col-source" />
                              <col className="explorer-col-status" />
                              <col className="explorer-col-duration" />
                              {isDemo ? <col className="explorer-col-contractor" /> : null}
                              {isDemo ? <col className="explorer-col-bbb" /> : null}
                            </colgroup>
                            <thead>
                              <tr>
                                <th scope="col">Permit</th>
                                <th scope="col">Property</th>
                                <th scope="col">Source</th>
                                <th scope="col">Status</th>
                                <th scope="col">Duration</th>
                                {isDemo ? <th scope="col">Contractor</th> : null}
                                {isDemo ? <th scope="col">BBB</th> : null}
                              </tr>
                            </thead>
                            <tbody>
                              {permitRows.map((row, i) => {
                                const permitNumber = String(row.permit_number ?? "");
                                const parcel = String(row.parcel_identifier ?? "");
                                const street = String(row.address_street ?? "");
                                const city = String(row.address_city ?? "")
                                  .replace(/,\s*PA$/i, "")
                                  .trim();
                                const sourceClass = String(
                                  row.source_class ?? "unknown",
                                ) as PermitSourceClass;
                                const status = String(row.improvement_status ?? MISSING);
                                const duration = permitOpenDurationLabel({
                                  improvement_status: row.improvement_status,
                                  opened_date: row.opened_date,
                                  permit_issue_date: row.permit_issue_date,
                                });
                                const roofing = Boolean(row.is_roofing);
                                const isSynthetic = sourceClass === "syntheticDemo";
                                const contractorName = String(row.contractor_name ?? "").trim();
                                const bbb = lookupContractorBbb(contractorRoster, contractorName);
                                return (
                                  <tr key={`${permitNumber}-${i}`}>
                                    <th scope="row" className="explorer-prop-cell">
                                      <strong>{permitNumber}</strong>
                                      {roofing ? (
                                        <span className="explorer-prop-cell__meta">
                                          roofing-classified
                                          {isSynthetic ? " · synthetic demo" : ""}
                                        </span>
                                      ) : null}
                                    </th>
                                    <td data-label="Property" className="explorer-prop-cell">
                                      <span className="explorer-prop-cell__name">
                                        {street || parcel}
                                        {city ? `, ${city}` : ""}
                                      </span>
                                      {parcel ? (
                                        <span className="explorer-prop-cell__meta">{parcel}</span>
                                      ) : null}
                                    </td>
                                    <td data-label="Source" className="explorer-text-cell">
                                      {permitSourceClassLabel(sourceClass)}
                                    </td>
                                    <td data-label="Status" className="explorer-text-cell">
                                      {status}
                                    </td>
                                    <td data-label="Duration" className="explorer-metric">
                                      {isPermitOpen(row.improvement_status)
                                        ? (duration ?? "open · date n/a")
                                        : "closed"}
                                    </td>
                                    {isDemo ? (
                                      <td data-label="Contractor" className="explorer-text-cell">
                                        {contractorName || (
                                          <span className="explorer-na">{MISSING}</span>
                                        )}
                                      </td>
                                    ) : null}
                                    {isDemo ? (
                                      <td data-label="BBB" className="explorer-metric">
                                        {bbb ? (
                                          <span className="tabular-nums">{bbb}</span>
                                        ) : (
                                          <span className="explorer-na">{MISSING}</span>
                                        )}
                                      </td>
                                    ) : null}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <QueryResultsPagination
                          page={permitPage}
                          pageSize={QUERY_PAGE_SIZE}
                          total={permitListTotal}
                          onPageChange={(p) => void fetchPermitPage(p)}
                          disabled={permitPageLoading}
                          label="Permit results pagination"
                        />
                      </div>
                    )}
                  </section>
                ) : null}

                {parcelTotal > 0 || permitListTotal > 0 ? (
                  <aside className="explorer-geo" role="note">
                    <p>{queryIntentNote(howKind, permitsPublished ? chesterPermitCounts : null)}</p>
                  </aside>
                ) : null}
                <p className="explorer-section-lede mt-3">
                  Next: the MCP tab, with <code>county: "{county.mcpKey}"</code> on the same
                  files.
                </p>
              </>
            )}
          </div>
        ) : null}
      </div>

      <QueryHowToDialog open={howOpen} onOpenChange={setHowOpen} />

      <CenterMapDialog
        open={mapOpen}
        onOpenChange={setMapOpen}
        countySlug={county.slug}
        draft={mapDraft}
        onDraftChange={setMapDraft}
        onApply={() => {
          syncCenter(mapDraft);
          setMapOpen(false);
        }}
      />
    </>
  );
}
