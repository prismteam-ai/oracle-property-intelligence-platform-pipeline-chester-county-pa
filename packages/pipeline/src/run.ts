import * as path from 'node:path';

import {
  businessContentColumns,
  permitContentColumns,
  propertyContentColumns,
  type PermitRecord,
  type PipelineRun,
  type RunTriggerValue,
  type SourceRunStats,
} from '@oracle/schema';
import {
  SYNTHETIC_ROOFING_SOURCE,
  SYNTHETIC_TIMELINE_ANCHOR,
  buildContractorRoster,
  generateRoofData,
} from '@oracle/synthetic';

import { writeCoverage } from './coverage';
import type { SourceDelta } from './delta';
import { appendRun, lastPublishedRun, newRunId, readLedger } from './ledger';
import { ENERGOV_LAYERS, fetchEnerGovPermits } from './sources/energov';
import {
  BUSINESS_REGISTRATIONS,
  PARCELS,
  RESIDENTIAL_CONSTRUCTION,
  UNAVAILABLE_SOURCES,
} from './sources/catalog';
import { fetchBusinesses } from './sources/businesses';
import { fetchConstructionYears } from './sources/construction';
import { fetchParcels } from './sources/parcels';
import { OracleStore } from './store';

export interface RunOptions {
  dataDir: string;
  /** How this run was started. Required: a run that cannot say is a run you cannot attribute. */
  trigger: RunTriggerValue;
  /** Cap records per source. Used for fast smoke runs; omit for a full county pull. */
  limit?: number;
}

export interface RunResult {
  run: PipelineRun;
  propertyParquet: string;
  permitParquet: string;
  businessParquet: string;
}

const PRIMARY_COUNTY = 'Chester';

/**
 * Execute one ingestion run end to end.
 *
 * Order matters and is not arbitrary: permits load before the property rollup so `permit_count`
 * reflects this run's permits, and the validation gate runs before any export so a failed run
 * cannot produce a publishable artifact.
 */
export async function executeRun(options: RunOptions): Promise<RunResult> {
  const startedAt = new Date();
  const runId = newRunId(startedAt);

  const ledger = await readLedger(options.dataDir, PRIMARY_COUNTY);
  // The last run that actually exported, not merely the last that finished: a partial run
  // fails the gate and writes no Parquet, so naming it as the baseline would put a run id in the
  // ledger beside figures that were measured against an older run's artifacts.
  const previous = lastPublishedRun(ledger);

  const store = await OracleStore.open({ dataDir: options.dataDir });
  const sources: SourceRunStats[] = [];
  const notes: string[] = [];

  try {
    // --- Properties ---
    const parcelStart = Date.now();
    let propertyShard = 0;
    const parcelResult = await fetchParcels(
      runId,
      async (records) => {
        await store.writeShard('properties', propertyShard, records);
        propertyShard += 1;
      },
      options.limit,
    );
    await store.loadShards('properties');

    // Reconcile before anything reads a count, so every number reported downstream — the source
    // stats, the totals, the gate — describes the same reconciled set.
    const collapsed = await store.reconcileDuplicateParcels();
    const propertyCount = await store.count('properties');

    if (collapsed > 0) {
      notes.push(
        `${collapsed} duplicate parcel rows reconciled. The county publishes one feature per ` +
          `polygon, so parcels divided by a road or stream arrive as several identical rows ` +
          `sharing a UPI; one row per parcel is retained, preferring the row carrying geometry.`,
      );
    }

    sources.push({
      sourceSystem: PARCELS.system,
      sourceLabel: PARCELS.label,
      sourceUrl: PARCELS.baseUrl,
      coverage: { countyName: PARCELS.county, isPrimary: true, fallbackReason: null },
      recordsFetched: parcelResult.fetched,
      recordsLoaded: propertyCount,
      ...PENDING_DELTA,
      fetchDurationMs: Date.now() - parcelStart,
      limitations: PARCELS.limitations,
    });

    if (parcelResult.skippedBadGeometry > 0) {
      notes.push(
        `${parcelResult.skippedBadGeometry} parcels had coordinates that did not reproject into ` +
          `the county envelope and carry no lat/lon; they remain queryable but not mappable.`,
      );
    }
    if (parcelResult.skippedMissingUpi > 0) {
      notes.push(
        `${parcelResult.skippedMissingUpi} parcels lacked a UPI and were excluded, since an ` +
          `unjoinable parcel cannot be reconciled against permits.`,
      );
    }

    // --- Authoritative construction years ---
    // Runs after reconciliation so it updates the surviving row for each parcel, and before the
    // synthetic stage so a real basis is in place by the time generation decides what to skip.
    const constructionStart = Date.now();
    const construction = await fetchConstructionYears(options.limit);
    const constructionMatched = await store.applyConstructionYears(construction.rows);

    sources.push({
      sourceSystem: RESIDENTIAL_CONSTRUCTION.system,
      sourceLabel: RESIDENTIAL_CONSTRUCTION.label,
      sourceUrl: RESIDENTIAL_CONSTRUCTION.baseUrl,
      coverage: {
        countyName: RESIDENTIAL_CONSTRUCTION.county,
        isPrimary: true,
        fallbackReason: null,
      },
      recordsFetched: construction.fetched,
      recordsLoaded: constructionMatched,
      ...PENDING_DELTA,
      fetchDurationMs: Date.now() - constructionStart,
      limitations: RESIDENTIAL_CONSTRUCTION.limitations,
    });

    notes.push(
      `${constructionMatched.toLocaleString('en-US')} parcels carry a county-published built_year ` +
        `from ${construction.fetched.toLocaleString('en-US')} construction records ` +
        `(roof_age_basis='construction_year_proxy'). This is the only authoritative year built in ` +
        `the dataset; the assessment roll publishes none.`,
    );

    // --- Permits ---
    let permitShard = 0;

    for (const layer of ENERGOV_LAYERS) {
      const permitStart = Date.now();
      const permitResult = await fetchEnerGovPermits(
        layer,
        runId,
        async (records) => {
          await store.writeShard('permits', permitShard, records);
          permitShard += 1;
        },
        options.limit,
      );

      sources.push({
        sourceSystem: layer.source.system,
        sourceLabel: layer.source.label,
        sourceUrl: layer.source.baseUrl,
        coverage: { countyName: layer.source.county, isPrimary: true, fallbackReason: null },
        recordsFetched: permitResult.fetched,
        recordsLoaded: permitResult.transformed,
        ...PENDING_DELTA,
        fetchDurationMs: Date.now() - permitStart,
        limitations: layer.source.limitations,
      });

      if (permitResult.unmatchedToParcel > 0) {
        notes.push(
          `${permitResult.unmatchedToParcel} ${layer.source.label} records carry no UPI and are ` +
            `retained unmatched, matching Elephant's own treatment of portal-sourced permits.`,
        );
      }
    }

    await store.loadShards('permits');

    // --- Generated signals for the sources with no lawful feed ---
    // Kept as its own clearly-named stage rather than folded into the transforms above, so the
    // boundary between what was sourced and what was generated is obvious in the code as well as
    // in the data. See docs/provenance.md.
    await store.clearShards();
    const synthetic = await applySyntheticSignals(store, runId, sources);

    // Reconcile after every permit source has landed, generated ones included, and before anything
    // reads a count — the same rule the parcel reconciler follows above. The per-source figures
    // pushed while fetching are transform counts, so they are refreshed from the reconciled table
    // rather than left describing rows that no longer exist.
    const permitDuplicates = await store.reconcilePermitDuplicates();
    await applyReconciledPermitCounts(store, sources);

    const permitCount = await store.count('permits');

    if (permitDuplicates.collapsed > 0) {
      notes.push(
        `${permitDuplicates.collapsed} duplicate permit rows reconciled. The EnerGov well and ` +
          `sewage layers republish a permit as several features — one permit arrived 31 times — ` +
          `so counts were overstated and a parcel reached the CRM carrying the same open permit ` +
          `repeatedly. One row per permit id is retained, preferring the most complete row.`,
      );
    }
    if (permitDuplicates.divergentGroups > 0) {
      notes.push(
        `${permitDuplicates.divergentGroups} of those permits were published with conflicting ` +
          `details rather than as exact copies — the county attributes one permit to two parties, ` +
          `so reconciling them keeps one contractor name and discards the other. The rest were ` +
          `byte-identical and collapsing them lost nothing.`,
      );
    }

    // --- Registered businesses ---
    // Loaded last of the real sources: it resolves against parcel addresses, so the parcel table
    // has to be reconciled first or a business would match a row that is about to be collapsed.
    const businessStart = Date.now();
    const businesses = await fetchBusinesses(runId, PRIMARY_COUNTY, options.limit);
    let businessShard = 0;
    await store.writeShard('businesses', businessShard, businesses.records);
    businessShard += 1;
    await store.loadShards('businesses');
    const businessCount = await store.count('businesses');
    const businessesMatched = await store.resolveBusinessParcels();

    sources.push({
      sourceSystem: BUSINESS_REGISTRATIONS.system,
      sourceLabel: BUSINESS_REGISTRATIONS.label,
      sourceUrl: BUSINESS_REGISTRATIONS.baseUrl,
      coverage: {
        countyName: BUSINESS_REGISTRATIONS.county,
        isPrimary: true,
        fallbackReason: null,
      },
      recordsFetched: businesses.fetched,
      recordsLoaded: businessCount,
      ...PENDING_DELTA,
      fetchDurationMs: Date.now() - businessStart,
      limitations: BUSINESS_REGISTRATIONS.limitations,
    });

    notes.push(
      `${businessCount.toLocaleString('en-US')} registered businesses loaded from ` +
        `${businesses.fetched.toLocaleString('en-US')} upstream rows — the Department of State ` +
        `publishes one row per business-officer pair, folded here into one record per filing.`,
    );

    // --- Derivations over the reconciled set ---
    await store.derivePermitRollup();
    await store.deriveBbbContractorFlag();
    notes.push(
      `${synthetic.roofAges.toLocaleString('en-US')} residential parcels carry a generated roof ` +
        `age (roof_age_basis='synthetic'), covering the parcels the construction layer does not ` +
        `reach; their built_year is left null rather than generated. ` +
        `${synthetic.permits.toLocaleString('en-US')} generated roofing permits added.`,
    );
    const tenanted = await store.deriveSunbizTenantFlag();
    notes.push(
      `${businessesMatched.toLocaleString('en-US')} businesses sit within 50 m of exactly one ` +
        `parcel and are placed on it, flagging ${tenanted.toLocaleString('en-US')} parcels as ` +
        `having a registered business tenant (has_sunbiz_tenant). The parcel layer publishes no ` +
        `city or postcode, so businesses are matched on coordinates; where several parcels are ` +
        `equally close the business is published with a null parcel rather than placed on a guess.`,
    );
    const outOfArea = await store.deriveOutOfAreaOwners();
    notes.push(
      `${outOfArea} parcels have an owner mailing ZIP outside the observed in-county set.`,
    );

    // Sources the story asks for that have no lawful automated feed. Declared every run so the
    // summary states plainly what is absent and why, rather than silently omitting it.
    for (const unavailable of UNAVAILABLE_SOURCES) {
      sources.push({
        sourceSystem: unavailable.system,
        sourceLabel: unavailable.label,
        sourceUrl: unavailable.baseUrl,
        coverage: {
          countyName: unavailable.county,
          isPrimary: unavailable.isPrimaryCounty,
          fallbackReason: null,
        },
        recordsFetched: 0,
        recordsLoaded: 0,
        inserted: 0,
        updated: 0,
        unchanged: 0,
        removed: 0,
        fetchDurationMs: 0,
        limitations: unavailable.limitations,
      });
    }

    const propertyParquet = path.join(
      options.dataDir,
      'query-tables',
      'chester',
      'query-table.parquet',
    );
    const permitParquet = path.join(
      options.dataDir,
      'query-tables',
      'chester',
      'permit-table.parquet',
    );
    const businessParquet = path.join(
      options.dataDir,
      'query-tables',
      'chester',
      'business-table.parquet',
    );

    // --- Change detection ---
    // Runs after every derivation and before the export, and that order is the whole correctness
    // argument. Earlier, and the hash covers rows that derivePermitRollup, deriveOutOfAreaOwners
    // and the synthetic stage are still about to rewrite. Later, and exportParquet has already
    // overwritten the very file being compared against.
    const baselineNotes = await applyDeltas(store, sources, {
      propertyParquet,
      permitParquet,
      businessParquet,
    });
    notes.push(...baselineNotes);

    const validation = await store.runValidationGate();

    if (validation.passed) {
      await store.exportParquet('properties', propertyParquet);
      await store.exportParquet('permits', permitParquet);
      await store.exportParquet('businesses', businessParquet);
    } else {
      notes.push(
        `Publication gate failed: ${validation.failureReason ?? 'unknown'}. No artifacts exported.`,
      );
    }

    const totals = sumTotals(sources);
    const run: PipelineRun = {
      runId,
      startedAt: startedAt.toISOString(),
      completedAt: new Date().toISOString(),
      status: validation.passed ? 'succeeded' : 'partial',
      trigger: options.trigger,
      previousRunId: previous?.runId ?? null,
      primaryCounty: PRIMARY_COUNTY,
      sources,
      totals: {
        properties: propertyCount,
        permits: permitCount,
        businesses: businessCount,
        inserted: totals.inserted,
        updated: totals.updated,
        unchanged: totals.unchanged,
      },
      validation,
      published: [],
      notes,
    };

    await appendRun(options.dataDir, run);
    // Coverage is published with the tables so consumers can qualify an answer by what the
    // dataset actually contains rather than assuming it is complete.
    await writeCoverage(options.dataDir, run);

    return { run, propertyParquet, permitParquet, businessParquet };
  } finally {
    store.close();
  }
}

interface SyntheticSummary {
  roofAges: number;
  permits: number;
}

/**
 * Generate the signals Chester County publishes no obtainable feed for, and record them as their
 * own source in the run summary so the split between sourced and generated data is stated rather
 * than implied.
 *
 * Applies only where nothing authoritative exists. Parcels covered by the construction layer keep
 * their county-published year and are skipped here.
 */
async function applySyntheticSignals(
  store: OracleStore,
  runId: string,
  sources: SourceRunStats[],
): Promise<SyntheticSummary> {
  const startedAt = Date.now();
  // The generated timeline is anchored, not taken from the clock, so a rerun over an unchanged
  // parcel set regenerates byte-identical records. See SYNTHETIC_TIMELINE_ANCHOR.
  const now = SYNTHETIC_TIMELINE_ANCHOR;
  const roster = buildContractorRoster();

  // Parcels that already carry an authoritative basis are excluded entirely — from roof ages and
  // from generated permits alike. Generated data never overwrites sourced data, and a home built
  // in the last eight years would not plausibly carry a decade-stale roofing permit either.
  const parcels = await store.query<{
    parcel_identifier: string;
    property_id: string;
    property_type: string | null;
    municipality: string | null;
    county_name: string;
  }>(`
    SELECT parcel_identifier, property_id, property_type, municipality, county_name
    FROM properties
    WHERE property_type = 'Residential' AND roof_age_basis = 'unknown';
  `);

  const roofAges: { parcel_identifier: string; roof_age_years: number }[] = [];
  let permitShard = 0;
  let permitBuffer: PermitRecord[] = [];
  let permitTotal = 0;

  for (const parcel of parcels) {
    const generated = generateRoofData(
      {
        parcelIdentifier: parcel.parcel_identifier,
        propertyId: parcel.property_id,
        propertyType: parcel.property_type,
        municipality: parcel.municipality,
        countyName: parcel.county_name,
      },
      roster,
      runId,
      now,
    );
    if (generated === null) continue;

    roofAges.push({
      parcel_identifier: generated.parcelIdentifier,
      roof_age_years: generated.roofAgeYears,
    });

    if (generated.permits.length > 0) {
      permitBuffer.push(...generated.permits);
      if (permitBuffer.length >= 5000) {
        await store.writeShard('permits', permitShard, permitBuffer);
        permitTotal += permitBuffer.length;
        permitShard += 1;
        permitBuffer = [];
      }
    }
  }

  if (permitBuffer.length > 0) {
    await store.writeShard('permits', permitShard, permitBuffer);
    permitTotal += permitBuffer.length;
  }

  await store.loadShards('permits');
  const appliedRoofAges = await store.applySyntheticRoofAges(roofAges);

  sources.push({
    sourceSystem: SYNTHETIC_ROOFING_SOURCE,
    sourceLabel: 'Generated — roof age, roofing permits, contractor identity, BBB rating',
    sourceUrl: 'docs/provenance.md',
    coverage: { countyName: PRIMARY_COUNTY, isPrimary: true, fallbackReason: null },
    recordsFetched: permitTotal,
    recordsLoaded: permitTotal,
    // Diffed like any other source. The generator is deterministic, so a repeat run over an
    // unchanged parcel set regenerates identical records — reporting them as newly inserted
    // would overstate every incremental run by the full generated volume.
    ...PENDING_DELTA,
    fetchDurationMs: Date.now() - startedAt,
    limitations: [
      {
        kind: 'unavailable',
        detail:
          'Generated, not sourced. Every record carries provenance_tier=synthetic and every roof ' +
          "age carries roof_age_basis='synthetic'. built_year is left null rather than filled: " +
          'the only parcels with a year built are the ones the county publishes one for. Filter ' +
          "roof_age_basis <> 'synthetic' for strictly source-backed data.",
        evidence: 'docs/source-constraints.md',
      },
    ],
  });

  return { roofAges: appliedRoofAges, permits: permitTotal };
}

/**
 * Restate each permit source's loaded count from the reconciled table.
 *
 * The figures pushed while fetching are transform counts — how many records the source yielded, not
 * how many survive. Before reconciliation those were the same number; now the sewage layer alone
 * loses 994 rows to duplicates. Leaving them would have the Sources tab report a total that the
 * table itself contradicts, which is the kind of quiet disagreement between a count and its
 * dataset that this pipeline exists to prevent.
 */
async function applyReconciledPermitCounts(
  store: OracleStore,
  sources: SourceRunStats[],
): Promise<void> {
  const counts = await store.query<{ source_system: string; loaded: number }>(`
    SELECT source_system, count(*) AS loaded FROM permits GROUP BY source_system;
  `);
  const bySource = new Map(counts.map((row) => [row.source_system, Number(row.loaded)]));

  for (const source of sources) {
    const loaded = bySource.get(source.sourceSystem);
    if (loaded !== undefined) source.recordsLoaded = loaded;
  }
}

/**
 * A source's delta before the diff has run.
 *
 * The figures cannot be known while a source is being fetched: the rows it just loaded are still
 * going to be reconciled, derived over and generated onto, and hashing them early would compare a
 * row against a version of itself that never gets published. Every source is pushed with zeros and
 * `applyDeltas` fills them in once the table is final.
 */
const PENDING_DELTA: SourceDelta = { inserted: 0, updated: 0, unchanged: 0, removed: 0 };

interface ParquetBaselines {
  propertyParquet: string;
  permitParquet: string;
  businessParquet: string;
}

/**
 * Measure what changed since the last published run, and write it onto the source stats.
 *
 * Three diffs, not two. Properties and permits each group by `source_system`, which covers every
 * source that owns its rows. The construction layer owns none — it updates three columns on rows
 * the parcel source created, so those rows carry `source_system='chesco_arcgis_parcels'` and
 * grouping alone would file a Planning Commission correction under the assessor. It is scoped to
 * the rows it is actually responsible for instead.
 *
 * Sources with no lawful feed keep their zeros. They loaded nothing, so nothing about them
 * changed, and that is what zero already means for them.
 */
async function applyDeltas(
  store: OracleStore,
  sources: SourceRunStats[],
  baselines: ParquetBaselines,
): Promise<string[]> {
  const propertyDelta = await store.diffAgainstParquet({
    table: 'properties',
    parquetPath: baselines.propertyParquet,
    identityColumn: 'parcel_identifier',
    hashColumns: propertyContentColumns,
    scope: null,
  });
  const permitDelta = await store.diffAgainstParquet({
    table: 'permits',
    parquetPath: baselines.permitParquet,
    identityColumn: 'property_improvement_id',
    hashColumns: permitContentColumns,
    scope: null,
  });
  const businessDelta = await store.diffAgainstParquet({
    table: 'businesses',
    parquetPath: baselines.businessParquet,
    identityColumn: 'business_id',
    hashColumns: businessContentColumns,
    scope: null,
  });
  const constructionDelta = await store.diffAgainstParquet({
    table: 'properties',
    parquetPath: baselines.propertyParquet,
    identityColumn: 'parcel_identifier',
    hashColumns: ['built_year', 'roof_age_years', 'roof_age_basis'],
    scope: {
      where: "roof_age_basis = 'construction_year_proxy'",
      attributeTo: RESIDENTIAL_CONSTRUCTION.system,
    },
  });

  const measured = new Map([
    ...propertyDelta.bySource,
    ...permitDelta.bySource,
    ...businessDelta.bySource,
    ...constructionDelta.bySource,
  ]);

  for (const source of sources) {
    const delta = measured.get(source.sourceSystem);
    if (delta !== undefined) Object.assign(source, delta);
  }

  // Deduplicated: all three diffs read the property or permit artifact, so a first run reports the
  // same absence twice and a reader does not need to be told twice.
  return [
    ...new Set(
      [
        propertyDelta.baselineSkippedReason,
        permitDelta.baselineSkippedReason,
        businessDelta.baselineSkippedReason,
        constructionDelta.baselineSkippedReason,
      ].filter((reason): reason is string => reason !== null),
    ),
  ];
}

function sumTotals(sources: readonly SourceRunStats[]): {
  inserted: number;
  updated: number;
  unchanged: number;
} {
  return sources.reduce(
    (acc, s) => ({
      inserted: acc.inserted + s.inserted,
      updated: acc.updated + s.updated,
      unchanged: acc.unchanged + s.unchanged,
    }),
    { inserted: 0, updated: 0, unchanged: 0 },
  );
}
