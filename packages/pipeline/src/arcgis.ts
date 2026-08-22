/**
 * A small, typed ArcGIS REST client.
 *
 * Chester County's layers cap responses at 2,000 features, so a full 194,715-parcel pull is
 * roughly 98 sequential requests. That is the single slowest part of the pipeline, which is why
 * page size, concurrency and retry behaviour are all explicit here rather than buried in a
 * general-purpose HTTP helper.
 */

export interface ArcGisFeature<A> {
  attributes: A;
  geometry?: { x?: number; y?: number; rings?: number[][][] };
}

interface ArcGisQueryResponse<A> {
  features?: ArcGisFeature<A>[];
  exceededTransferLimit?: boolean;
  error?: { code: number; message: string; details?: string[] };
}

export interface ArcGisQueryOptions {
  /** Attribute columns to return. `*` is accepted but wasteful on wide layers. */
  outFields: string;
  where?: string;
  returnGeometry?: boolean;
  /** Output spatial reference. 4326 asks the server to reproject for us. */
  outSR?: number;
  pageSize?: number;
  /** Stop after this many features. Used by `--limit` for fast smoke runs. */
  maxRecords?: number;
}

const DEFAULT_PAGE_SIZE = 2000;
const MAX_ATTEMPTS = 4;
const RETRY_BASE_MS = 600;
const REQUEST_TIMEOUT_MS = 90_000;

export class ArcGisError extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly attempts: number,
  ) {
    super(message);
    this.name = 'ArcGisError';
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchJson<T>(url: string): Promise<T> {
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
      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_ATTEMPTS) {
        // Exponential backoff. These are public endpoints with no published rate limit, so we
        // stay deliberately gentle rather than hammering a county server.
        await sleep(RETRY_BASE_MS * 2 ** (attempt - 1));
      }
    }
  }

  throw new ArcGisError(
    `Request failed after ${MAX_ATTEMPTS} attempts: ${String(lastError)}`,
    url,
    MAX_ATTEMPTS,
  );
}

/** Total feature count for a layer, without transferring any features. */
export async function countFeatures(layerUrl: string, where = '1=1'): Promise<number> {
  const url = `${layerUrl}/query?where=${encodeURIComponent(where)}&returnCountOnly=true&f=json`;
  const body = await fetchJson<{ count?: number; error?: { message: string } }>(url);

  if (body.error) throw new ArcGisError(body.error.message, url, 1);
  if (typeof body.count !== 'number') {
    throw new ArcGisError('Response contained no count', url, 1);
  }
  return body.count;
}

/**
 * Page through every feature in a layer.
 *
 * Yields a page at a time rather than accumulating, so a 194k-parcel pull streams into DuckDB
 * instead of sitting in memory as one enormous array.
 */
export async function* queryAllFeatures<A>(
  layerUrl: string,
  options: ArcGisQueryOptions,
): AsyncGenerator<ArcGisFeature<A>[], void, undefined> {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const where = options.where ?? '1=1';
  let offset = 0;
  let yielded = 0;

  for (;;) {
    const params = new URLSearchParams({
      where,
      outFields: options.outFields,
      returnGeometry: String(options.returnGeometry ?? false),
      resultOffset: String(offset),
      resultRecordCount: String(pageSize),
      // Without an explicit order the server does not guarantee stable paging across requests,
      // which silently duplicates and drops rows on a long pull.
      orderByFields: 'OBJECTID',
      f: 'json',
    });
    if (options.outSR !== undefined) params.set('outSR', String(options.outSR));

    const url = `${layerUrl}/query?${params.toString()}`;
    const body = await fetchJson<ArcGisQueryResponse<A>>(url);

    if (body.error) throw new ArcGisError(body.error.message, url, 1);

    const features = body.features ?? [];
    if (features.length === 0) return;

    if (options.maxRecords !== undefined && yielded + features.length >= options.maxRecords) {
      yield features.slice(0, options.maxRecords - yielded);
      return;
    }

    yield features;
    yielded += features.length;
    offset += features.length;

    if (features.length < pageSize) return;
  }
}
