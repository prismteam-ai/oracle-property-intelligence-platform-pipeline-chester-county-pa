import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { propertyContentColumns } from '@oracle/schema';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { firstRunDelta } from '../src/delta';
import { OracleStore } from '../src/store';

/**
 * Row-level change detection.
 *
 * The figure this exists to make real is `updated`, which was reported as a hardcoded zero because
 * a count difference cannot see an edit. Every case below is one way that number can be wrong, and
 * two of them are ways it can be wrong while looking right: a run that reports the whole county as
 * changed because it hashed the run id, and a run that reports nothing as changed because it
 * silently found no baseline. Both would read as a working pipeline.
 *
 * A real DuckDB and a real Parquet in a temp directory rather than a stub, deliberately — the
 * subject is a SQL join against a file on disk, and a fake would be testing the fake.
 */

let directories: string[] = [];

async function emptyStore(): Promise<OracleStore> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'oracle-delta-'));
  directories.push(dataDir);
  return OracleStore.open({ dataDir });
}

async function insertParcel(
  store: OracleStore,
  parcel: string,
  owner: string,
  source = 'chesco_arcgis_parcels',
  runId = 'run-one',
): Promise<void> {
  await store.query(`
    INSERT INTO properties (property_id, parcel_identifier, source_system, county_name, state_code,
                            roof_age_basis, provenance_tier, ingest_run_id, owner_name)
    VALUES ('chester-${parcel}', '${parcel}', '${source}', 'Chester', 'PA', 'unknown',
            'authoritative', '${runId}', '${owner}');
  `);
}

/** Publish the current table, so the next diff has a baseline exactly as a real run would. */
async function publish(store: OracleStore, dataDir: string): Promise<string> {
  const target = path.join(dataDir, 'query-table.parquet');
  await store.exportParquet('properties', target);
  return target;
}

const diffProperties = (store: OracleStore, parquetPath: string) =>
  store.diffAgainstParquet({
    table: 'properties',
    parquetPath,
    identityColumn: 'parcel_identifier',
    hashColumns: propertyContentColumns,
    scope: null,
  });

afterAll(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  directories = [];
});

describe('firstRunDelta', () => {
  it('counts everything as inserted rather than as unchanged', () => {
    // Reporting a first load as unchanged would show the run that built the dataset as the run
    // that did nothing.
    expect(firstRunDelta(193_229)).toEqual({
      inserted: 193_229,
      updated: 0,
      unchanged: 0,
      removed: 0,
    });
  });
});

describe('diffAgainstParquet', () => {
  let store: OracleStore;
  let dataDir: string;

  beforeEach(async () => {
    store = await emptyStore();
    dataDir = directories[directories.length - 1] as string;
  });

  it('reports a repeated run as unchanged, even though the run id changed', async () => {
    // The regression that matters most. ingest_run_id and source_fetched_at differ on every run by
    // construction, so a hash that included them would report all 193,229 parcels as updated daily
    // and bury the few hundred the county actually moves.
    await insertParcel(store, '1-9-197', 'Smith', 'chesco_arcgis_parcels', 'run-one');
    const parquet = await publish(store, dataDir);

    await store.query(`UPDATE properties SET ingest_run_id = 'run-two';`);

    const outcome = await diffProperties(store, parquet);
    expect(outcome.baselineSkippedReason).toBeNull();
    expect(outcome.bySource.get('chesco_arcgis_parcels')).toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 1,
      removed: 0,
    });
  });

  it('reports an edited row as updated rather than as unchanged', async () => {
    // This is the whole point: a count diff sees two rows before and two rows after and concludes
    // nothing happened, whatever the owner column now says.
    await insertParcel(store, '1-9-197', 'Smith');
    await insertParcel(store, '2-4-11', 'Jones');
    const parquet = await publish(store, dataDir);

    await store.query(`UPDATE properties SET owner_name = 'Smith Family Trust'
                       WHERE parcel_identifier = '1-9-197';`);

    expect((await diffProperties(store, parquet)).bySource.get('chesco_arcgis_parcels')).toEqual({
      inserted: 0,
      updated: 1,
      unchanged: 1,
      removed: 0,
    });
  });

  it('tells an inserted row from a removed one', async () => {
    await insertParcel(store, '1-9-197', 'Smith');
    const parquet = await publish(store, dataDir);

    await store.query(`DELETE FROM properties;`);
    await insertParcel(store, '9-9-999', 'Newcomer');

    expect((await diffProperties(store, parquet)).bySource.get('chesco_arcgis_parcels')).toEqual({
      inserted: 1,
      updated: 0,
      unchanged: 0,
      removed: 1,
    });
  });

  it('attributes each count to the source that owns the row', async () => {
    // A run summary that reported one total would not answer the question the Sources tab exists
    // to answer, which is which upstream moved.
    await insertParcel(store, '1-9-197', 'Smith', 'chesco_arcgis_parcels');
    await insertParcel(store, '5-5-5', 'Other', 'other_source');
    const parquet = await publish(store, dataDir);

    await store.query(`UPDATE properties SET owner_name = 'Changed'
                       WHERE source_system = 'other_source';`);

    const { bySource } = await diffProperties(store, parquet);
    expect(bySource.get('chesco_arcgis_parcels')).toMatchObject({ updated: 0, unchanged: 1 });
    expect(bySource.get('other_source')).toMatchObject({ updated: 1, unchanged: 0 });
  });

  it('reports no baseline rather than failing when the previous artifact is absent', async () => {
    // The honest first run, and also the run after a failed gate — the gate is what decides
    // whether an export happened at all, so a missing file is a normal state and not an error.
    await insertParcel(store, '1-9-197', 'Smith');

    const outcome = await diffProperties(store, path.join(dataDir, 'nothing-here.parquet'));
    expect(outcome.bySource.size).toBe(0);
    expect(outcome.baselineSkippedReason).toMatch(/first load/);
  });

  it('refuses a baseline that predates a hashed column, and names the column', async () => {
    // Binding a hash against a column the old file has never heard of fails the whole run. Saying
    // so and reporting a first load keeps the run publishable.
    await insertParcel(store, '1-9-197', 'Smith');
    const parquet = await publish(store, dataDir);

    const outcome = await store.diffAgainstParquet({
      table: 'properties',
      parquetPath: parquet,
      identityColumn: 'parcel_identifier',
      hashColumns: [...propertyContentColumns, 'column_added_next_year'],
      scope: null,
    });
    expect(outcome.bySource.size).toBe(0);
    expect(outcome.baselineSkippedReason).toMatch(/predates column_added_next_year/);
  });

  it('refuses a baseline whose identity column repeats, rather than multiplying the join', async () => {
    // The worst of the three skips, because it is the one that returns numbers. A FULL OUTER JOIN
    // on a repeated key produces a row per pair, so the counts come back inflated and plausible
    // instead of absent — which is exactly what the permit table looked like before it had a
    // reconciler.
    await insertParcel(store, '1-9-197', 'Smith');
    const parquet = path.join(dataDir, 'repeated.parquet');
    const target = parquet.replaceAll('\\', '/');
    await store.query(`
      COPY (SELECT * FROM properties UNION ALL SELECT * FROM properties)
      TO '${target}' (FORMAT parquet);
    `);

    const outcome = await diffProperties(store, parquet);
    expect(outcome.bySource.size).toBe(0);
    expect(outcome.baselineSkippedReason).toMatch(/repeats parcel_identifier on 1 rows/);
  });

  it('counts only the rows a scoped source is responsible for', async () => {
    // The construction layer creates no rows — it updates columns on parcel rows, which carry the
    // parcel source's name. Grouping by source_system would file its corrections under the
    // assessor, so it is scoped to the rows it actually touched instead.
    await insertParcel(store, '1-9-197', 'Smith');
    await insertParcel(store, '2-4-11', 'Jones');
    await store.query(`UPDATE properties SET roof_age_basis = 'construction_year_proxy',
                       built_year = 2019 WHERE parcel_identifier = '1-9-197';`);
    const parquet = await publish(store, dataDir);

    await store.query(`UPDATE properties SET built_year = 2020
                       WHERE parcel_identifier = '1-9-197';`);

    const outcome = await store.diffAgainstParquet({
      table: 'properties',
      parquetPath: parquet,
      identityColumn: 'parcel_identifier',
      hashColumns: ['built_year', 'roof_age_years', 'roof_age_basis'],
      scope: {
        where: "roof_age_basis = 'construction_year_proxy'",
        attributeTo: 'chesco_residential_construction',
      },
    });

    // One row in scope, and it changed. The untouched parcel is not counted as unchanged here,
    // because it was never this source's to report on.
    expect(outcome.bySource.get('chesco_residential_construction')).toEqual({
      inserted: 0,
      updated: 1,
      unchanged: 0,
      removed: 0,
    });
  });
});
