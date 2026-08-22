import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';

import type { QueryExecutor } from './tools';

/**
 * A DuckDB connection with the published county tables attached as views.
 *
 * The tables are read straight from their published URLs over HTTP byte ranges — there is no
 * local copy, no import step, and no database to keep in sync. Pointing this at the IPFS gateway
 * instead of a local path is a change of one environment variable.
 */

export interface DatasetUrls {
  propertyTable: string;
  permitTable: string;
}

/**
 * Where the published tables live.
 *
 * The default is the deployed dataset, not a local path. That makes the server work on a fresh
 * clone with no ingestion, no credentials and no setup — and it is the honest default, because
 * reading published Parquet over HTTP is exactly what this architecture claims to do. Point
 * `ORACLE_DATASET_BASE` at a local `data/query-tables/chester` directory, or at an IPFS gateway,
 * to read from somewhere else.
 */
const PUBLISHED_DATASET_BASE = 'https://d3dix6yacibswc.cloudfront.net/dataset';

/** Resolve dataset locations from the environment, defaulting to the published dataset. */
export function datasetUrlsFromEnv(): DatasetUrls {
  const base = process.env['ORACLE_DATASET_BASE'] ?? PUBLISHED_DATASET_BASE;

  return {
    propertyTable: process.env['ORACLE_PROPERTY_TABLE'] ?? `${base}/query-table.parquet`,
    permitTable: process.env['ORACLE_PERMIT_TABLE'] ?? `${base}/permit-table.parquet`,
  };
}

export interface DatasetConnection {
  execute: QueryExecutor;
  close: () => void;
  urls: DatasetUrls;
}

/** JSON has no BigInt, and every DuckDB count comes back as a 64-bit integer. */
function normalise(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      typeof value === 'bigint'
        ? Number.isSafeInteger(Number(value))
          ? Number(value)
          : value.toString()
        : value,
    ]),
  );
}

export async function openDataset(urls: DatasetUrls): Promise<DatasetConnection> {
  const instance = await DuckDBInstance.create(':memory:');
  const connection: DuckDBConnection = await instance.connect();

  // Remote Parquet over HTTP needs httpfs. Loading it is harmless when the tables are local.
  if (urls.propertyTable.startsWith('http')) {
    await connection.run('INSTALL httpfs; LOAD httpfs;');
  }

  await connection.run(
    `CREATE OR REPLACE VIEW properties AS SELECT * FROM read_parquet('${urls.propertyTable}');`,
  );
  await connection.run(
    `CREATE OR REPLACE VIEW permits AS SELECT * FROM read_parquet('${urls.permitTable}');`,
  );

  return {
    urls,
    execute: async (sql: string) => {
      const reader = await connection.runAndReadAll(sql);
      return reader.getRowObjects().map(normalise);
    },
    close: () => connection.closeSync(),
  };
}
