import * as duckdb from '@duckdb/duckdb-wasm';
import duckdbEhWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import duckdbMvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import duckdbEh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import duckdbMvp from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import { municipalityViewSql } from '@oracle/schema';

import { resolveDatasetSource, type DatasetSource } from './config';

/**
 * DuckDB running inside the visitor's browser.
 *
 * There is no query server. The published Parquet files are read directly over HTTP byte ranges,
 * so the analytical engine is the visitor's own tab and the hosting cost of answering a query is
 * exactly zero. That is the whole point of the architecture, not an optimisation of it.
 *
 * The WASM binaries are bundled with the site rather than pulled from a CDN: an external script
 * origin is one more thing that can be blocked, rate-limited, or simply go away.
 */

const BUNDLES: duckdb.DuckDBBundles = {
  mvp: { mainModule: duckdbMvp, mainWorker: duckdbMvpWorker },
  eh: { mainModule: duckdbEh, mainWorker: duckdbEhWorker },
};

export interface OracleDb {
  query: <T = Record<string, unknown>>(sql: string) => Promise<T[]>;
  source: DatasetSource;
}

let instance: Promise<OracleDb> | null = null;

/** JSON cannot represent BigInt, and DuckDB returns 64-bit integers for every count. */
function normalise(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  }
  return value;
}

async function bootstrap(): Promise<OracleDb> {
  const bundle = await duckdb.selectBundle(BUNDLES);
  if (bundle.mainWorker === null) {
    throw new Error('No compatible DuckDB WASM bundle for this browser');
  }

  const worker = new Worker(bundle.mainWorker, { type: 'module' });
  const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
  const db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);

  const connection = await db.connect();
  const source = resolveDatasetSource();

  // Views rather than tables: a view resolves the remote Parquet lazily per query, so opening the
  // page costs one metadata read instead of a fifteen-megabyte download.
  await connection.query(`
    CREATE OR REPLACE VIEW properties AS
    SELECT * FROM read_parquet('${source.propertyTable}');
  `);
  await connection.query(`
    CREATE OR REPLACE VIEW permits AS
    SELECT * FROM read_parquet('${source.permitTable}');
  `);

  await connection.query(`
    CREATE OR REPLACE VIEW businesses AS
    SELECT * FROM read_parquet('${source.businessTable}');
  `);

  // The parcel layer stores municipality as a bare code with no lookup published alongside it, so
  // without this the agent cannot answer "which properties are in West Chester". Registered from a
  // literal, so it costs no fetch.
  await connection.query(municipalityViewSql());

  return {
    source,
    query: async <T,>(sql: string): Promise<T[]> => {
      const result = await connection.query(sql);
      return result.toArray().map((row) => {
        const record = row.toJSON() as Record<string, unknown>;
        return Object.fromEntries(
          Object.entries(record).map(([key, value]) => [key, normalise(value)]),
        ) as T;
      });
    },
  };
}

/** Shared connection. Bootstrapping twice would download the WASM runtime twice. */
export function getDb(): Promise<OracleDb> {
  instance ??= bootstrap();
  return instance;
}
