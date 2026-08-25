import * as path from 'node:path';

import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import { municipalityViewSql } from '@oracle/schema';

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
  businessTable: string;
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
    businessTable: process.env['ORACLE_BUSINESS_TABLE'] ?? `${base}/business-table.parquet`,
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

/** Where the two tables live. Decided once, because httpfs and the lockdown must agree. */
interface DatasetLocations {
  /** Tables reachable over HTTP. Non-empty means the connection needs network access. */
  remote: string[];
  /** Distinct directories holding tables on disk. Non-empty means it needs local reads. */
  localDirectories: string[];
}

function locate(urls: DatasetUrls): DatasetLocations {
  const tables = [urls.propertyTable, urls.permitTable, urls.businessTable];
  const isRemote = (table: string) => table.startsWith('http');

  return {
    remote: tables.filter(isRemote),
    // The two tables are separately configurable, so they can sit in different directories.
    localDirectories: [
      ...new Set(
        tables
          .filter((table) => !isRemote(table))
          .map((table) => path.dirname(path.resolve(table)).replaceAll('\\', '/')),
      ),
    ],
  };
}

/**
 * Take away the connection's ability to reach anything but the dataset.
 *
 * The tools accept SQL, and `assertReadOnly` only checks the statement's shape. DuckDB's readers
 * are table functions, so `SELECT * FROM read_text('/etc/passwd')` is a perfectly ordinary SELECT
 * — a tool advertised as read-only county data was a file-exfiltration primitive for whatever
 * agent drove it.
 *
 * The fix belongs in the engine rather than the parser. Blocklisting `read_text|read_csv|glob|…`
 * is enumerable and rots: the next DuckDB release adds a reader and the hole silently reopens.
 * Each capability is instead granted only if the dataset actually needs it, and `lock_configuration`
 * makes that one-way for the life of the connection.
 *
 * **Call this after the views exist, never before.** Resolving `read_parquet` touches the local
 * filesystem even for an `https://` URL, so restricting first fails view creation outright.
 */
async function restrictFilesystem(
  connection: DuckDBConnection,
  { remote, localDirectories }: DatasetLocations,
): Promise<void> {
  if (localDirectories.length === 0) {
    await connection.run("SET disabled_filesystems = 'LocalFileSystem';");
  } else {
    // Doubled single quotes are the SQL escape; a directory is operator-supplied, not untrusted,
    // but interpolating one unescaped is the kind of habit that eventually meets a hostile string.
    const list = localDirectories.map((dir) => `'${dir.replaceAll("'", "''")}'`).join(', ');
    await connection.run(`SET allowed_directories = [${list}];`);
  }

  // httpfs *is* external access, so this can only be closed when nothing is fetched over it.
  if (remote.length === 0) {
    await connection.run('SET enable_external_access = false;');
  }

  await connection.run('SET lock_configuration = true;');
}

export async function openDataset(urls: DatasetUrls): Promise<DatasetConnection> {
  const instance = await DuckDBInstance.create(':memory:');
  const connection: DuckDBConnection = await instance.connect();

  const locations = locate(urls);

  // Remote Parquet over HTTP needs httpfs. Loading it is harmless when the tables are local.
  if (locations.remote.length > 0) {
    await connection.run('INSTALL httpfs; LOAD httpfs;');
  }

  await connection.run(
    `CREATE OR REPLACE VIEW properties AS SELECT * FROM read_parquet('${urls.propertyTable}');`,
  );
  await connection.run(
    `CREATE OR REPLACE VIEW permits AS SELECT * FROM read_parquet('${urls.permitTable}');`,
  );
  await connection.run(
    `CREATE OR REPLACE VIEW businesses AS SELECT * FROM read_parquet('${urls.businessTable}');`,
  );
  // Reads from a literal rather than a file, so it is unaffected by the lockdown below — but it
  // still has to be created before `lock_configuration` closes the connection to new DDL.
  await connection.run(municipalityViewSql());

  await restrictFilesystem(connection, locations);

  return {
    urls,
    execute: async (sql: string) => {
      const reader = await connection.runAndReadAll(sql);
      return reader.getRowObjects().map(normalise);
    },
    close: () => connection.closeSync(),
  };
}
