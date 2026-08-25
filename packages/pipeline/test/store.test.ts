import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { OracleStore } from '../src/store';

/**
 * The publication gate and the duplicate reconciler.
 *
 * These are the two places where a mistake is expensive and quiet. The gate is the last thing
 * standing between a bad run and a published artifact — and because publishing is
 * content-addressed, a wrong Parquet cannot be withdrawn once it propagates. The reconciler
 * decides which of several rows sharing a UPI survives, and if that choice ever stopped being
 * deterministic, two runs over identical upstream data would produce different bytes and every
 * downstream CID would churn for no reason.
 *
 * Rows are inserted with SQL rather than through `writeShard`, deliberately: the subject here is
 * the reconcile and gate logic, and building 49-column fixtures would bury it. Only the eight
 * NOT NULL columns are supplied; everything else defaults to null, which is also the realistic
 * shape of a sparse county record.
 */

let directories: string[] = [];

async function emptyStore(): Promise<OracleStore> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'oracle-store-'));
  directories.push(dataDir);
  return OracleStore.open({ dataDir });
}

/** One property row. `geometry` decides whether it carries a lat/lon, which drives reconciliation. */
async function insertParcel(
  store: OracleStore,
  parcel: string,
  sourceId: string,
  geometry: 'mapped' | 'unmapped' = 'mapped',
): Promise<void> {
  const latitude = geometry === 'mapped' ? '39.96' : 'NULL';
  await store.query(`
    INSERT INTO properties (property_id, parcel_identifier, request_identifier, source_system,
                            county_name, state_code, roof_age_basis, provenance_tier,
                            ingest_run_id, latitude)
    VALUES ('chester-${parcel}', '${parcel}', '${sourceId}', 'test', 'Chester', 'PA',
            'unknown', 'authoritative', 'run-test', ${latitude});
  `);
}

afterAll(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  directories = [];
});

describe('reconcileDuplicateParcels', () => {
  let store: OracleStore;

  beforeEach(async () => {
    store = await emptyStore();
  });

  it('collapses rows sharing a parcel identifier to one', async () => {
    // The county publishes one feature per polygon, so a parcel split by a road arrives twice.
    await insertParcel(store, '1-9-197', '100');
    await insertParcel(store, '1-9-197', '101');
    await insertParcel(store, '2-4-11', '102');

    await expect(store.reconcileDuplicateParcels()).resolves.toBe(1);
    await expect(store.count('properties')).resolves.toBe(2);
  });

  it('keeps the row carrying geometry, whatever order it arrived in', async () => {
    // A parcel that survives without coordinates is queryable but not mappable — losing the
    // mapped row to an arbitrary tiebreak would silently drop a property off the map.
    await insertParcel(store, '1-9-197', '100', 'unmapped');
    await insertParcel(store, '1-9-197', '101', 'mapped');

    await store.reconcileDuplicateParcels();

    const rows = await store.query<{ request_identifier: string }>(
      `SELECT request_identifier FROM properties WHERE parcel_identifier = '1-9-197';`,
    );
    expect(rows[0]?.request_identifier).toBe('101');
  });

  it('breaks a tie on the lowest source id, so reruns are byte-identical', async () => {
    // Determinism is what lets a rerun over unchanged data produce the same Parquet. Without it
    // every republish would mint a new CID for identical facts.
    await insertParcel(store, '1-9-197', '205');
    await insertParcel(store, '1-9-197', '100');
    await insertParcel(store, '1-9-197', '150');

    await store.reconcileDuplicateParcels();

    const rows = await store.query<{ request_identifier: string }>(
      `SELECT request_identifier FROM properties;`,
    );
    expect(rows[0]?.request_identifier).toBe('100');
  });

  it('reports nothing collapsed when every parcel is already unique', async () => {
    await insertParcel(store, '1-9-197', '100');
    await insertParcel(store, '2-4-11', '101');

    await expect(store.reconcileDuplicateParcels()).resolves.toBe(0);
  });
});

describe('runValidationGate', () => {
  let store: OracleStore;

  beforeEach(async () => {
    store = await emptyStore();
  });

  it('passes when every row is one distinct parcel', async () => {
    await insertParcel(store, '1-9-197', '100');
    await insertParcel(store, '2-4-11', '101');

    const gate = await store.runValidationGate();

    expect(gate).toMatchObject({
      parquetRowCount: 2,
      distinctParcelCount: 2,
      duplicateParcelCount: 0,
      nullParcelCount: 0,
      passed: true,
      failureReason: null,
    });
  });

  it('fails on duplicates, and says how many', async () => {
    // This is the gate's whole reason to exist: reconciliation running before it means a
    // duplicate here is a bug in the pipeline, not in the county's data.
    await insertParcel(store, '1-9-197', '100');
    await insertParcel(store, '1-9-197', '101');

    const gate = await store.runValidationGate();

    expect(gate.passed).toBe(false);
    expect(gate.duplicateParcelCount).toBe(1);
    expect(gate.failureReason).toMatch(/duplicate parcel keys/);
  });

  it('fails on an empty table rather than publishing nothing', async () => {
    // A run that fetched nothing is a failure, not an empty success — publishing it would replace
    // a good dataset with a valid, empty one.
    const gate = await store.runValidationGate();

    expect(gate.passed).toBe(false);
    expect(gate.failureReason).toMatch(/no rows to publish/);
  });

  it('never sees a null parcel key, because the schema refuses one first', async () => {
    // The gate counts null keys, but `parcel_identifier` is NOT NULL in the staging DDL, so that
    // count is structurally always zero — the real defence is the column constraint, and this is
    // what actually holds the line. The gate keeps its check as the contract it publishes, and so
    // that relaxing the DDL later fails loudly rather than silently.
    await expect(
      store.query(`
        INSERT INTO properties (property_id, parcel_identifier, source_system, county_name,
                                state_code, roof_age_basis, provenance_tier, ingest_run_id)
        VALUES ('chester-orphan', NULL, 'test', 'Chester', 'PA', 'unknown', 'authoritative',
                'run-test');
      `),
    ).rejects.toThrow(/NOT NULL constraint failed/i);

    await insertParcel(store, '1-9-197', '100');
    await expect(store.runValidationGate()).resolves.toMatchObject({
      nullParcelCount: 0,
      passed: true,
    });
  });
});

/**
 * One permit row. `contractor` is the field the divergent county duplicates disagree on, so it
 * doubles as the completeness signal the reconciler tiebreaks on.
 */
async function insertPermit(
  store: OracleStore,
  improvementId: string,
  contractor: string | null = null,
  source = 'chesco_energov_well_permits',
): Promise<void> {
  const name = contractor === null ? 'NULL' : `'${contractor}'`;
  await store.query(`
    INSERT INTO permits (property_improvement_id, source_system, county_name, is_roofing,
                         provenance_tier, ingest_run_id, contractor_name)
    VALUES ('${improvementId}', '${source}', 'Chester', FALSE, 'authoritative', 'run-test', ${name});
  `);
}

describe('reconcilePermitDuplicates', () => {
  let store: OracleStore;

  beforeEach(async () => {
    store = await emptyStore();
  });

  it('collapses a permit the county republished to one row', async () => {
    // The EnerGov layers repeat a permit as several features, exactly as the parcel layer repeats
    // a parcel. One permit arrived 31 times; left alone every permit count was overstated.
    await insertPermit(store, 'well-071760');
    await insertPermit(store, 'well-071760');
    await insertPermit(store, 'well-071760');
    await insertPermit(store, 'well-000001');

    await expect(store.reconcilePermitDuplicates()).resolves.toMatchObject({ collapsed: 2 });
    await expect(store.count('permits')).resolves.toBe(2);
  });

  it('keeps the more complete row, so a real contractor is not the one discarded', async () => {
    // 34 of the county's duplicate groups disagree on contractor_name. Dropping the populated row
    // would lose the only contractor identity on the field the roofing CRM exists to surface.
    await insertPermit(store, 'sewage-150155', null);
    await insertPermit(store, 'sewage-150155', 'J L Hanna LLC');

    await store.reconcilePermitDuplicates();

    const rows = await store.query<{ contractor_name: string | null }>(
      `SELECT contractor_name FROM permits;`,
    );
    expect(rows[0]?.contractor_name).toBe('J L Hanna LLC');
  });

  it('reports groups that disagreed separately from exact copies', async () => {
    // Collapsing byte-identical rows loses nothing; collapsing conflicting ones throws a real
    // value away. A single count would hide the difference, so the run notes state both.
    await insertPermit(store, 'identical-1');
    await insertPermit(store, 'identical-1');
    await insertPermit(store, 'divergent-1', 'Brandywine Roofing');
    await insertPermit(store, 'divergent-1', 'Stephanie Rosenlund');

    await expect(store.reconcilePermitDuplicates()).resolves.toEqual({
      collapsed: 2,
      divergentGroups: 1,
    });
  });

  it('breaks a tie on content, so reruns are byte-identical', async () => {
    // Permits carry no source row id, so the parcel reconciler's `request_identifier` tiebreak has
    // no equivalent here. Without a total ordering two runs over identical upstream data would
    // publish different bytes and churn every downstream CID for nothing.
    const survivor = async (): Promise<string | null> => {
      const fresh = await emptyStore();
      await insertPermit(fresh, 'tie-1', 'Kennett Roof Systems');
      await insertPermit(fresh, 'tie-1', 'Oxford Exteriors');
      await fresh.reconcilePermitDuplicates();
      const rows = await fresh.query<{ contractor_name: string | null }>(
        `SELECT contractor_name FROM permits;`,
      );
      return rows[0]?.contractor_name ?? null;
    };

    expect(await survivor()).toBe(await survivor());
  });

  it('reports nothing collapsed when every permit is already unique', async () => {
    await insertPermit(store, 'well-1');
    await insertPermit(store, 'well-2');

    await expect(store.reconcilePermitDuplicates()).resolves.toEqual({
      collapsed: 0,
      divergentGroups: 0,
    });
  });
});
