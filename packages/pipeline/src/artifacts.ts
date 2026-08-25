import * as path from 'node:path';

/**
 * The files a completed run publishes, and the flat names they are served under.
 *
 * Two things copy these into place and they have to agree on both halves: `stage-data` before a
 * hand-run deploy, and the scheduled ingest Lambda writing straight to the site bucket. A name that
 * matched in one and not the other would leave the site serving a stale table beside a fresh
 * ledger — which reads as a working dataset right up until someone checks a number against it.
 *
 * The nesting is flattened on the way out because the site serves one directory. `dataset-coverage`
 * is deliberately absent: it is published to IPFS with the tables and is not read by the web app,
 * so serving a second copy from the CDN would create a second place for it to be wrong.
 */
export interface PublishedFile {
  /** Where the run wrote it, relative to the pipeline data directory. */
  source: string;
  /** What it is served as, at `/dataset/<served>`. */
  served: string;
}

const TABLES = path.join('query-tables', 'chester');

export const PUBLISHED_FILES: readonly PublishedFile[] = [
  { source: path.join(TABLES, 'query-table.parquet'), served: 'query-table.parquet' },
  { source: path.join(TABLES, 'permit-table.parquet'), served: 'permit-table.parquet' },
  { source: path.join(TABLES, 'business-table.parquet'), served: 'business-table.parquet' },
  { source: 'run-ledger.json', served: 'run-ledger.json' },
];

/** What a browser should be told about caching one of these. */
export function cacheControlFor(served: string): string {
  // Five minutes, not a day. These objects are replaced in place by a scheduled run rather than
  // content-hashed like the rest of the bundle, so CloudFront's default one-day TTL would make a
  // nightly refresh invisible until the day after it happened — a scheduler whose output nobody
  // can see is indistinguishable from no scheduler.
  return served.endsWith('.parquet')
    ? 'public, max-age=300'
    : // The ledger is a hundred kilobytes and is the thing a reader checks to see whether the
      // schedule fired, so it revalidates rather than sitting in a cache.
      'public, max-age=60, must-revalidate';
}
