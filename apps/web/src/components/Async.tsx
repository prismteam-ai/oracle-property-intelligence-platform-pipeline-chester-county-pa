import type { ReactNode } from 'react';

import type { AsyncState } from '../hooks/useAsync';

/**
 * Failures that mean "the dataset has not been published" rather than "something went wrong".
 *
 * DuckDB reports a missing Parquet as a pattern-match failure, and the run ledger simply 404s and
 * falls through to the SPA shell. Both are the first-run condition, not an error.
 */
const DATASET_MISSING =
  /No files found that match the pattern|run ledger returned HTTP 40|Unexpected token/i;

interface AsyncBoundaryProps<T> {
  state: AsyncState<T>;
  children: (data: T) => ReactNode;
  /** What is being loaded, so the pending state says something useful. */
  label: string;
  empty?: (data: T) => boolean;
  emptyMessage?: string;
}

/**
 * Render the three outcomes of a query distinctly.
 *
 * An error must never render as an empty table: "no properties match your filters" and "the
 * dataset could not be reached" look identical if both produce a blank panel, and only one of
 * them means the user should widen their search.
 */
export function AsyncBoundary<T>({
  state,
  children,
  label,
  empty,
  emptyMessage = 'No matching records.',
}: AsyncBoundaryProps<T>) {
  if (state.loading) {
    return (
      <p className="status status--loading" role="status">
        Loading {label}…
      </p>
    );
  }

  if (state.error !== null) {
    // A missing dataset is not a failure — it means the pipeline has not run yet. Showing a red
    // error box for that would be misleading and unhelpful: nothing is broken, and the reader
    // needs two commands, not a stack trace. An empty screen is an invitation to act.
    if (DATASET_MISSING.test(state.error.message)) {
      return (
        <div className="status status--setup">
          <p>
            No dataset is published yet, so there is nothing to show. Run the pipeline and stage its
            output, then reload:
          </p>
          <pre className="result">just ingest{'\n'}just stage-data</pre>
          <p className="muted">
            A full Chester County ingestion takes about eighty seconds and needs no credentials.
          </p>
        </div>
      );
    }

    return (
      <p className="status status--error" role="alert">
        Could not load {label} — {state.error.message}
      </p>
    );
  }

  if (state.data === null) {
    return <p className="status status--error">No result for {label}.</p>;
  }

  if (empty?.(state.data) === true) {
    return <p className="status status--empty">{emptyMessage}</p>;
  }

  return <>{children(state.data)}</>;
}
