import * as path from 'node:path';

import type { PermitRecord, PipelineRun, SourceRunStats } from '@oracle/schema';
import {
  SYNTHETIC_ROOFING_SOURCE,
  buildContractorRoster,
  generateRoofData,
} from '@oracle/synthetic';

import { writeCoverage } from './coverage';
import { appendRun, lastSuccessfulRun, newRunId, readLedger } from './ledger';
import { ENERGOV_LAYERS, fetchEnerGovPermits } from './sources/energov';
import { PARCELS, RESIDENTIAL_CONSTRUCTION, UNAVAILABLE_SOURCES } from './sources/catalog';
import { fetchConstructionYears } from './sources/construction';
import { fetchParcels } from './sources/parcels';
import { OracleStore } from './store';

export interface RunOptions {
  dataDir: string;
  /** Cap records per source. Used for fast smoke runs; omit for a full county pull. */
  limit?: number;
}

export interface RunResult {
  run: PipelineRun;
  propertyParquet: string;
  permitParquet: string;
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
  const previous = lastSuccessfulRun(ledger);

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
      ...deltaAgainst(previous, PARCELS.system, propertyCount),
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
      ...deltaAgainst(previous, RESIDENTIAL_CONSTRUCTION.system, constructionMatched),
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
        ...deltaAgainst(previous, layer.source.system, permitResult.transformed),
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
    const synthetic = await applySyntheticSignals(store, runId, sources, previous);

    const permitCount = await store.count('permits');

    // --- Derivations over the reconciled set ---
    await store.derivePermitRollup();
    await store.deriveBbbContractorFlag();
    notes.push(
      `${synthetic.roofAges.toLocaleString('en-US')} residential parcels carry a generated roof ` +
        `age (roof_age_basis='synthetic'), covering the parcels the construction layer does not ` +
        `reach; their built_year is left null rather than generated. ` +
        `${synthetic.permits.toLocaleString('en-US')} generated roofing permits added.`,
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

    const validation = await store.runValidationGate();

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

    if (validation.passed) {
      await store.exportParquet('properties', propertyParquet);
      await store.exportParquet('permits', permitParquet);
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
      previousRunId: previous?.runId ?? null,
      primaryCounty: PRIMARY_COUNTY,
      sources,
      totals: {
        properties: propertyCount,
        permits: permitCount,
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

    return { run, propertyParquet, permitParquet };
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
  previous: PipelineRun | null,
): Promise<SyntheticSummary> {
  const startedAt = Date.now();
  const now = new Date();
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
    ...deltaAgainst(previous, SYNTHETIC_ROOFING_SOURCE, permitTotal),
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
 * Compare this run's count for a source against the previous run's.
 *
 * A count delta is a coarse signal — it cannot distinguish an edited record from an unchanged one
 * — so `updated` stays zero here rather than being invented. Row-level change detection would need
 * a content hash per record diffed against the previous run's; that is not implemented, and
 * reporting a fabricated update count in its absence would be worse than reporting none.
 */
function deltaAgainst(
  previous: PipelineRun | null,
  sourceSystem: string,
  currentCount: number,
): Pick<SourceRunStats, 'inserted' | 'updated' | 'unchanged' | 'removed'> {
  const before = previous?.sources.find((s) => s.sourceSystem === sourceSystem)?.recordsLoaded ?? 0;
  const difference = currentCount - before;

  return {
    inserted: difference > 0 ? difference : 0,
    updated: 0,
    unchanged: Math.min(before, currentCount),
    removed: difference < 0 ? -difference : 0,
  };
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
