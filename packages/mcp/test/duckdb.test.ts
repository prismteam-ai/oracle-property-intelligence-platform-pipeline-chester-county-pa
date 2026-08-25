import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { DuckDBInstance } from '@duckdb/node-api';
import { beforeAll, describe, expect, it } from 'vitest';

import { openDataset, type DatasetConnection } from '../src/duckdb';

/**
 * The tools take SQL, and `assertReadOnly` only checks its shape. DuckDB's readers are table
 * functions, so `SELECT * FROM read_text('/etc/passwd')` is a well-formed SELECT — before the
 * connection was restricted, the MCP server would run it and hand back the file.
 *
 * This is the one piece of Tier 2 with a test, because it is the piece that can fail *silently*:
 * remove the restriction and every query still works, only the hole comes back. Break the
 * ordering instead and view creation fails loudly on the next run, which needs no test to notice.
 *
 * Deliberately driven through `openDataset` rather than the restriction helper directly. Testing
 * the helper alone would prove the lock works while still passing if someone deleted the call to
 * it — which is the regression this exists to catch.
 *
 * Builds its own two-row Parquet in a temp directory, so it needs no published dataset and no
 * network and holds in CI, where `packages/pipeline/data` does not exist.
 */

/** DuckDB wants forward slashes in a path literal, on every platform. */
const toPosix = (value: string): string => value.split(path.sep).join('/');

async function datasetInTempDir(): Promise<{ directory: string; dataset: DatasetConnection }> {
  const directory = toPosix(await mkdtemp(path.join(tmpdir(), 'oracle-mcp-')));

  const seed = await (await DuckDBInstance.create(':memory:')).connect();
  for (const table of ['query-table', 'permit-table', 'business-table']) {
    await seed.run(
      `COPY (SELECT 'chester' AS county_name, 1 AS n) TO '${directory}/${table}.parquet' (FORMAT parquet);`,
    );
  }
  seed.closeSync();

  return {
    directory,
    dataset: await openDataset({
      propertyTable: `${directory}/query-table.parquet`,
      permitTable: `${directory}/permit-table.parquet`,
      businessTable: `${directory}/business-table.parquet`,
    }),
  };
}

describe('openDataset', () => {
  let dataset: DatasetConnection;
  let directory: string;

  beforeAll(async () => {
    ({ dataset, directory } = await datasetInTempDir());
  }, 60_000);

  it('serves the published tables', async () => {
    // The restriction has to close the hole without closing the product.
    await expect(dataset.execute('SELECT county_name FROM properties')).resolves.toEqual([
      { county_name: 'chester' },
    ]);
    await expect(dataset.execute('SELECT n FROM permits')).resolves.toEqual([{ n: 1 }]);
  });

  it('refuses to read a file outside the dataset directory', async () => {
    // The exploit verbatim: a well-formed SELECT that reads the filesystem. This passed before.
    await expect(dataset.execute(`SELECT content FROM read_text('package.json')`)).rejects.toThrow(
      /Permission Error|Cannot access file/i,
    );
  });

  it('refuses every other reader too, not just the one we thought of', async () => {
    // The control is the filesystem itself, not a list of function names — so a reader nobody
    // enumerated is refused by the same rule. That is the whole reason not to use a blocklist.
    await expect(dataset.execute(`SELECT * FROM read_csv('package.json')`)).rejects.toThrow(
      /Permission Error|Cannot access file/i,
    );
    await expect(
      dataset.execute(`SELECT * FROM read_parquet('elsewhere.parquet')`),
    ).rejects.toThrow(/Permission Error|Cannot access file/i);
  });

  it('cannot be handed the filesystem back', async () => {
    // Without the configuration lock, a caller could simply undo the restriction.
    await expect(dataset.execute(`SET allowed_directories = ['/']`)).rejects.toThrow(
      /Cannot change configuration option/i,
    );
    await expect(dataset.execute('SET lock_configuration = false')).rejects.toThrow(
      /Cannot change configuration option/i,
    );
  });

  it('keeps both tables readable when they sit in different directories', async () => {
    // `ORACLE_PROPERTY_TABLE` and `ORACLE_PERMIT_TABLE` are configured independently, so the two
    // tables need not share a parent. Scoping the allowance to one of them silently breaks the
    // other — which an earlier version of this did.
    const other = toPosix(await mkdtemp(path.join(tmpdir(), 'oracle-mcp-permits-')));
    const seed = await (await DuckDBInstance.create(':memory:')).connect();
    await seed.run(`COPY (SELECT 2 AS n) TO '${other}/permit-table.parquet' (FORMAT parquet);`);
    await seed.run(`COPY (SELECT 3 AS n) TO '${other}/business-table.parquet' (FORMAT parquet);`);
    seed.closeSync();

    const split = await openDataset({
      propertyTable: `${directory}/query-table.parquet`,
      permitTable: `${other}/permit-table.parquet`,
      businessTable: `${directory}/business-table.parquet`,
    });

    await expect(split.execute('SELECT n FROM permits')).resolves.toEqual([{ n: 2 }]);
    await expect(split.execute('SELECT county_name FROM properties')).resolves.toEqual([
      { county_name: 'chester' },
    ]);
    await expect(split.execute(`SELECT content FROM read_text('package.json')`)).rejects.toThrow(
      /Permission Error|Cannot access file/i,
    );
    split.close();
  }, 60_000);

  it('leaves the dataset directory readable', async () => {
    // Scoping to a directory rather than banning local reads outright is what keeps a local
    // pipeline run queryable.
    await expect(
      dataset.execute(
        `SELECT count(*) AS n FROM read_parquet('${directory}/permit-table.parquet')`,
      ),
    ).resolves.toEqual([{ n: 1 }]);
  });
});
