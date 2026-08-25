/**
 * A small, typed Socrata (SODA) client.
 *
 * The Commonwealth's open data portal answers the business registry, and it is a different API
 * with the same three lessons `arcgis.ts` learned. Responses are capped, so a 172,195-row Chester
 * pull is several requests. Paging without an explicit `$order` is not stable across requests and
 * silently duplicates and drops rows, so `$order=:id` — the dataset's own row id — is not optional.
 * And unauthenticated requests are throttled per IP rather than refused, which surfaces as an
 * intermittent 429 partway through a long pull rather than as a clean failure at the start.
 *
 * Kept separate from `arcgis.ts` rather than generalised into one HTTP helper: the two share
 * retry and backoff and nothing else, and a shared client would have to carry both APIs' paging
 * models, both error shapes and both notions of what an empty page means.
 */

/** SODA reports a bad query as a 200 carrying this shape instead of the expected array. */
interface SocrataErrorBody {
  message?: string;
  errorCode?: string;
}

export interface SocrataQueryOptions {
  /** `$select`. Omitted returns every column, which is wasteful on a wide dataset. */
  select?: string;
  where?: string;
  pageSize?: number;
  /** Stop after this many rows. Used by `--limit` for fast smoke runs. */
  maxRecords?: number;
}

const DEFAULT_PAGE_SIZE = 50_000;
const MAX_ATTEMPTS = 4;
const RETRY_BASE_MS = 600;
const REQUEST_TIMEOUT_MS = 90_000;

export class SocrataError extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly attempts: number,
  ) {
    super(message);
    this.name = 'SocrataError';
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchRows<T>(url: string): Promise<T[]> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { accept: 'application/json' },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      const body: unknown = await response.json();

      // A SODA error arrives as a 200 with an object body, where a successful query returns an
      // array. Checking the status alone reads a malformed query as an empty result set.
      if (!Array.isArray(body)) {
        const error = body as SocrataErrorBody;
        throw new Error(error.message ?? error.errorCode ?? 'unexpected response shape');
      }
      return body as T[];
    } catch (error) {
      lastError = error;
      if (attempt < MAX_ATTEMPTS) {
        // The portal throttles anonymous callers per IP rather than rejecting them outright, so
        // backing off is the correct response to a failure here, not a retry at full speed.
        await sleep(RETRY_BASE_MS * 2 ** (attempt - 1));
      }
    }
  }

  throw new SocrataError(
    `Request failed after ${MAX_ATTEMPTS} attempts: ${String(lastError)}`,
    url,
    MAX_ATTEMPTS,
  );
}

/**
 * Page through every row a query matches.
 *
 * Yields a page at a time rather than accumulating, matching `queryAllFeatures`. The caller
 * decides whether to stream it into DuckDB or collect it — the business source has to collect,
 * because one entity's officers can straddle a page boundary.
 */
export async function* queryAllRows<T>(
  resourceUrl: string,
  options: SocrataQueryOptions,
): AsyncGenerator<T[], void, undefined> {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  let offset = 0;
  let yielded = 0;

  for (;;) {
    const params = new URLSearchParams({
      $limit: String(pageSize),
      $offset: String(offset),
      // `:id` is the dataset's own immutable row identifier. Ordering by any published column
      // risks ties, and ties make paging non-deterministic in exactly the way that loses rows.
      $order: ':id',
    });
    if (options.select !== undefined) params.set('$select', options.select);
    if (options.where !== undefined) params.set('$where', options.where);

    const url = `${resourceUrl}?${params.toString()}`;
    const rows = await fetchRows<T>(url);

    if (rows.length === 0) return;

    if (options.maxRecords !== undefined && yielded + rows.length >= options.maxRecords) {
      yield rows.slice(0, options.maxRecords - yielded);
      return;
    }

    yield rows;
    yielded += rows.length;
    offset += rows.length;

    if (rows.length < pageSize) return;
  }
}
