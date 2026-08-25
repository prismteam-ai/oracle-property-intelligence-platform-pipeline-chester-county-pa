import { runLedgerSchema, type RunLedger } from '@oracle/schema';

import { resolveDatasetSource } from './config';

/**
 * The pipeline's own run history, written by each ingestion and published with the dataset.
 *
 * Loaded as plain JSON rather than queried through DuckDB: it is a few kilobytes describing runs,
 * not a dataset, and the overview has to render before the WASM runtime has finished starting.
 */
export async function loadRunLedger(): Promise<RunLedger> {
  const response = await fetch(resolveDatasetSource().runLedger);

  if (!response.ok) {
    throw new Error(`run ledger returned HTTP ${response.status}`);
  }
  // Parsed, not cast. The CDN can serve a ledger written before a field existed — `trigger` and
  // the permit gate counts are both defaulted for exactly that reason — and a cast would hand the
  // UI a value its type says is present while it renders as undefined.
  return runLedgerSchema.parse(await response.json());
}
