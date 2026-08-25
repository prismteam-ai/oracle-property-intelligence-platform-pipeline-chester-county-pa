import type { SourceRunStats } from '@oracle/schema';

/**
 * Row-level change detection against the previous published run.
 *
 * What this replaces reported record counts: it could say records appeared or disappeared and
 * nothing else, so `updated` was a hardcoded zero rather than an invented number. Here every row
 * is hashed over its content columns and diffed against the same row in the previous run's
 * Parquet, so all four figures are measured. The story asks for "record deltas"; a count
 * difference is not one.
 *
 * The baseline is the Parquet already sitting on disk from the last run, read in place through
 * `read_parquet()`. That is the whole trick — no second copy of the county, no hash index to
 * maintain, no state the pipeline has to be trusted to keep. Measured at 137 ms over 193,229 rows.
 *
 * DuckDB's variadic `hash()` rather than an md5 over concatenated columns. Concatenation is the
 * obvious approach and it is wrong twice over: SQL propagates null, so one null column hashes the
 * whole row to null and every sparse row collides with every other; and without a separator
 * ('ab', 'c') and ('a', 'bc') are the same string, so a value shifting across a column boundary
 * reads as unchanged. `hash()` is type-aware and has neither problem — verified for both, plus
 * that a null is distinct from an empty string and that the result is stable across connections.
 */

/** Delta against the previous published run, for one source. */
export type SourceDelta = Pick<SourceRunStats, 'inserted' | 'updated' | 'unchanged' | 'removed'>;

/** A source that owns no rows of its own, and so must be counted over a subset of another table. */
export interface DeltaScope {
  /** SQL predicate selecting the rows this source is responsible for. */
  where: string;
  /** The `source_system` these counts are reported under. */
  attributeTo: string;
}

export interface DeltaRequest {
  table: 'properties' | 'permits' | 'businesses';
  /** The previous run's Parquet. Absent, unreadable or schema-shifted means first-run semantics. */
  parquetPath: string;
  identityColumn: string;
  hashColumns: readonly string[];
  /** Null diffs the whole table and groups the result by `source_system`. */
  scope: DeltaScope | null;
}

export interface DeltaOutcome {
  /** Keyed by `source_system`. Empty when no baseline was usable. */
  bySource: Map<string, SourceDelta>;
  /** Null when a baseline was used; otherwise why it was not, verbatim into the run notes. */
  baselineSkippedReason: string | null;
}

/** What a run with no usable baseline reports: everything it loaded is new, nothing is unchanged. */
export function firstRunDelta(currentCount: number): SourceDelta {
  return { inserted: currentCount, updated: 0, unchanged: 0, removed: 0 };
}

const quoted = (columns: readonly string[]): string =>
  columns.map((column) => `"${column}"`).join(', ');

/**
 * The four counts, per source, in one pass.
 *
 * `FULL OUTER JOIN … ON` and never `USING`: `USING` merges the two identity columns into one, and
 * `curr.id IS NULL` then stops being able to tell which side a row is missing from — which is the
 * only thing separating an insert from a removal.
 *
 * The group key is `coalesce(curr.source_system, prev.source_system)`. A removed row has no current
 * side, so grouping on `curr.source_system` alone would file every removal under NULL and drop it
 * from the source that actually lost it.
 */
export function deltaSql(request: DeltaRequest): string {
  const { identityColumn, hashColumns, scope } = request;
  const parquet = request.parquetPath.replaceAll('\\', '/');
  const where = scope === null ? '' : `WHERE ${scope.where}`;
  const groupKey =
    scope === null ? `coalesce(curr.source_system, prev.source_system)` : `'${scope.attributeTo}'`;

  return `
    WITH curr AS (
      SELECT "${identityColumn}" AS id, source_system, hash(${quoted(hashColumns)}) AS digest
      FROM ${request.table}
      ${where}
    ),
    prev AS (
      SELECT "${identityColumn}" AS id, source_system, hash(${quoted(hashColumns)}) AS digest
      FROM read_parquet('${parquet}')
      ${where}
    )
    SELECT
      ${groupKey}                                                      AS source_system,
      count(*) FILTER (WHERE prev.id IS NULL)                          AS inserted,
      count(*) FILTER (WHERE curr.id IS NOT NULL AND prev.id IS NOT NULL
                         AND curr.digest <> prev.digest)               AS updated,
      count(*) FILTER (WHERE curr.id IS NOT NULL AND prev.id IS NOT NULL
                         AND curr.digest =  prev.digest)               AS unchanged,
      count(*) FILTER (WHERE curr.id IS NULL)                          AS removed
    FROM curr FULL OUTER JOIN prev ON curr.id = prev.id
    GROUP BY 1
    ORDER BY 1;
  `;
}
