import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import { type PipelineRun, type RunLedger, runLedgerSchema } from '@oracle/schema';

/**
 * The visible history of pipeline runs.
 *
 * The story asks for continuous ingestion rather than a one-shot load, evidenced by "a visible
 * history of pipeline runs (timestamps, source list, record counts, deltas, any source
 * limitations)". This file is that evidence: it is published alongside the dataset, rendered
 * verbatim in the UI, and is what makes a second run demonstrably a *second* run rather than a
 * repeat of the first.
 */

const LEDGER_FILENAME = 'run-ledger.json';
const MAX_RETAINED_RUNS = 50;

export function ledgerPath(dataDir: string): string {
  return path.join(dataDir, LEDGER_FILENAME);
}

export async function readLedger(dataDir: string, county: string): Promise<RunLedger> {
  try {
    const raw = await readFile(ledgerPath(dataDir), 'utf8');
    return runLedgerSchema.parse(JSON.parse(raw));
  } catch (error) {
    // A missing or unreadable ledger means this is the first run. A corrupt one must not be
    // silently overwritten, so anything other than "not found" is surfaced.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`Run ledger at ${ledgerPath(dataDir)} could not be read`, { cause: error });
    }
    return { county, updatedAt: new Date().toISOString(), runs: [] };
  }
}

export async function appendRun(dataDir: string, run: PipelineRun): Promise<RunLedger> {
  const ledger = await readLedger(dataDir, run.primaryCounty);

  const updated: RunLedger = {
    county: run.primaryCounty,
    updatedAt: new Date().toISOString(),
    // Newest first: the UI and the demo both open on the most recent run.
    runs: [run, ...ledger.runs.filter((r) => r.runId !== run.runId)].slice(0, MAX_RETAINED_RUNS),
  };

  await mkdir(dataDir, { recursive: true });
  await writeFile(ledgerPath(dataDir), `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
  return updated;
}

/** The most recent run that actually completed, used as the baseline for deltas. */
export function lastSuccessfulRun(ledger: RunLedger): PipelineRun | null {
  return ledger.runs.find((run) => run.status === 'succeeded' || run.status === 'partial') ?? null;
}

/**
 * A run identifier that sorts chronologically as a string.
 *
 * Deliberately not a UUID: run ids appear in the UI, in `ingest_run_id` on every record, and in
 * support conversations, so being able to read the timestamp off one is worth more than opacity.
 */
export function newRunId(now: Date = new Date()): string {
  return `run-${now.toISOString().replace(/[:.]/g, '-').replace('Z', 'Z')}`;
}

/**
 * The most recent run whose artifacts were actually written.
 *
 * `lastSuccessfulRun` accepts a partial run, and a partial run is one that failed the publication
 * gate — which means it exported nothing, so the Parquet still on disk belongs to some earlier run.
 * Naming a partial run as the baseline would record a `previousRunId` that the deltas beside it
 * were not measured against. The distinction only started to matter once change was measured
 * against the artifact rather than against a number in the ledger.
 */
export function lastPublishedRun(ledger: RunLedger): PipelineRun | null {
  return (
    ledger.runs.find((run) => run.status === 'succeeded' && run.validation?.passed === true) ?? null
  );
}
