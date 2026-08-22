import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import type { PipelineRun } from '@oracle/schema';

/**
 * The dataset coverage manifest, published alongside the query tables.
 *
 * Coverage exists so an answer can be qualified by what the dataset actually contains rather than
 * assuming it is complete. A consumer that knows roofing permits are generated, and that BBB
 * ratings have no source at all, can caveat its answer; one that only sees row counts cannot.
 *
 * This is public metadata and is published to IPFS like the tables themselves — consumers are
 * never pointed at object storage for it.
 */

export interface DatasetCoverageEntry {
  source: string;
  label: string;
  county: string;
  isPrimaryCounty: boolean;
  ingestedCount: number;
  /** What a complete ingestion would contain, when the source reports a total. */
  expectedCount: number | null;
  available: boolean;
  provenance: 'authoritative' | 'synthetic';
  limitations: { kind: string; detail: string; evidence: string | null }[];
}

export interface DatasetCoverage {
  county: string;
  state: string;
  generatedAt: string;
  runId: string;
  datasets: DatasetCoverageEntry[];
  totals: { properties: number; permits: number };
  notes: string[];
}

const SYNTHETIC_PREFIX = 'synthetic_';

export function buildCoverage(run: PipelineRun): DatasetCoverage {
  return {
    county: run.primaryCounty,
    state: 'PA',
    generatedAt: new Date().toISOString(),
    runId: run.runId,
    datasets: run.sources.map((source) => ({
      source: source.sourceSystem,
      label: source.sourceLabel,
      county: source.coverage.countyName,
      isPrimaryCounty: source.coverage.isPrimary,
      ingestedCount: source.recordsLoaded,
      // Fetched and loaded differ when records are reconciled or dropped, so the fetched count is
      // the honest "expected" figure. Sources that returned nothing report null rather than 0,
      // which would read as "complete and empty".
      expectedCount: source.recordsFetched > 0 ? source.recordsFetched : null,
      available: source.recordsLoaded > 0,
      provenance: source.sourceSystem.startsWith(SYNTHETIC_PREFIX) ? 'synthetic' : 'authoritative',
      limitations: source.limitations.map((limitation) => ({
        kind: limitation.kind,
        detail: limitation.detail,
        evidence: limitation.evidence,
      })),
    })),
    totals: { properties: run.totals.properties, permits: run.totals.permits },
    notes: run.notes,
  };
}

export async function writeCoverage(dataDir: string, run: PipelineRun): Promise<string> {
  const target = path.join(dataDir, 'dataset-coverage.json');
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(buildCoverage(run), null, 2)}\n`, 'utf8');
  return target;
}
