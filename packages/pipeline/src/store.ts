import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import type { PermitRecord, PropertyRecord, ValidationGate } from '@oracle/schema';

import type { ConstructionYear } from './sources/construction';

/**
 * DuckDB-backed staging store.
 *
 * Records land as newline-delimited JSON shards and are bulk-loaded with one `read_json` per
 * table, rather than inserted row by row. At 194,715 properties that is the difference between
 * a pipeline that finishes in seconds and one that finishes in minutes, and it keeps the
 * transform layer free of any database coupling — a shard is just a file.
 *
 * Column types are declared explicitly instead of inferred. Type inference over JSON will happily
 * decide a column of mostly-null ZIP codes is a BIGINT and silently drop the leading zero from
 * every address in the north of the county.
 */

const PROPERTY_DDL = `
  property_id             VARCHAR NOT NULL,
  property_cid            VARCHAR,
  request_identifier      VARCHAR,
  parcel_identifier       VARCHAR NOT NULL,
  source_system           VARCHAR NOT NULL,
  county_name             VARCHAR NOT NULL,
  state_code              VARCHAR NOT NULL,
  address_street          VARCHAR,
  address_city            VARCHAR,
  address_zip             VARCHAR,
  latitude                DOUBLE,
  longitude               DOUBLE,
  lot_size_acre           DOUBLE,
  lot_area_sqft           DOUBLE,
  exterior_wall_material  VARCHAR,
  roof_covering_material  VARCHAR,
  property_type           VARCHAR,
  property_usage_type     VARCHAR,
  built_year              BIGINT,
  livable_floor_area      DOUBLE,
  total_area              DOUBLE,
  assessed_value          DOUBLE,
  market_value            DOUBLE,
  land_value              DOUBLE,
  avm_value               DOUBLE,
  owner_name              VARCHAR,
  owners_text             VARCHAR,
  owner_count             BIGINT,
  owner_occupied          BOOLEAN,
  last_sale_date          VARCHAR,
  last_sale_price         DOUBLE,
  subdivision             VARCHAR,
  has_permits             BOOLEAN,
  permit_count            BIGINT,
  has_sunbiz_tenant       BOOLEAN,
  has_bbb_contractor      BOOLEAN,
  hoa_flag                BOOLEAN,
  owner_mailing_street    VARCHAR,
  owner_mailing_city      VARCHAR,
  owner_mailing_state     VARCHAR,
  owner_mailing_zip       VARCHAR,
  owner_is_out_of_area    BOOLEAN,
  municipality            VARCHAR,
  roof_age_years          BIGINT,
  roof_age_basis          VARCHAR NOT NULL,
  provenance_tier         VARCHAR NOT NULL,
  source_url              VARCHAR,
  source_fetched_at       VARCHAR,
  ingest_run_id           VARCHAR NOT NULL
`;

const PERMIT_DDL = `
  property_improvement_id   VARCHAR NOT NULL,
  property_id               VARCHAR,
  parcel_identifier         VARCHAR,
  permit_number             VARCHAR,
  improvement_type          VARCHAR,
  improvement_status        VARCHAR,
  improvement_action        VARCHAR,
  permit_issue_date         VARCHAR,
  application_received_date VARCHAR,
  final_inspection_date     VARCHAR,
  permit_close_date         VARCHAR,
  completion_date           VARCHAR,
  expiration_date           VARCHAR,
  opened_date               VARCHAR,
  source_system             VARCHAR NOT NULL,
  county_name               VARCHAR NOT NULL,
  project_description       VARCHAR,
  description               VARCHAR,
  estimated_job_value       DOUBLE,
  fee                       DOUBLE,
  municipality              VARCHAR,
  is_roofing                BOOLEAN NOT NULL,
  days_open                 BIGINT,
  contractor_name           VARCHAR,
  contractor_license        VARCHAR,
  contractor_bbb_rating     VARCHAR,
  contractor_bbb_score      DOUBLE,
  provenance_tier           VARCHAR NOT NULL,
  source_url                VARCHAR,
  source_fetched_at         VARCHAR,
  ingest_run_id             VARCHAR NOT NULL
`;

export interface StoreOptions {
  /** Directory for the DuckDB file and the NDJSON shards. */
  dataDir: string;
}

export class OracleStore {
  private constructor(
    private readonly connection: DuckDBConnection,
    private readonly dataDir: string,
    private readonly shardDir: string,
  ) {}

  static async open(options: StoreOptions): Promise<OracleStore> {
    const shardDir = path.join(options.dataDir, 'shards');
    await mkdir(shardDir, { recursive: true });

    const instance = await DuckDBInstance.create(path.join(options.dataDir, 'chester.duckdb'));
    const connection = await instance.connect();

    await connection.run(`CREATE OR REPLACE TABLE properties (${PROPERTY_DDL});`);
    await connection.run(`CREATE OR REPLACE TABLE permits (${PERMIT_DDL});`);

    return new OracleStore(connection, options.dataDir, shardDir);
  }

  /** Write one batch of records to a shard on disk. */
  async writeShard(
    table: 'properties' | 'permits',
    index: number,
    records: readonly (PropertyRecord | PermitRecord)[],
  ): Promise<void> {
    if (records.length === 0) return;

    const file = path.join(this.shardDir, `${table}-${String(index).padStart(5, '0')}.ndjson`);
    const body = records.map((record) => JSON.stringify(record)).join('\n');
    await writeFile(file, `${body}\n`, 'utf8');
  }

  /** Bulk-load every shard for a table. Returns the row count loaded. */
  async loadShards(table: 'properties' | 'permits'): Promise<number> {
    const glob = path.join(this.shardDir, `${table}-*.ndjson`).replaceAll('\\', '/');

    // Nothing to load is a legitimate state, not a failure: a stage can produce no records — the
    // generator emits no permits when it is given no residential parcels, which is what a small
    // `--limit` smoke run does. `read_json` over a glob matching no files raises an IO error, so
    // the emptiness has to be caught here rather than discovered as a crash.
    const shards = await readdir(this.shardDir).catch(() => [] as string[]);
    if (!shards.some((name) => name.startsWith(`${table}-`) && name.endsWith('.ndjson'))) {
      return this.count(table);
    }

    await this.connection.run(`
      INSERT INTO ${table}
      SELECT * FROM read_json(
        '${glob}',
        format = 'newline_delimited',
        columns = ${table === 'properties' ? this.columnStruct(PROPERTY_DDL) : this.columnStruct(PERMIT_DDL)}
      );
    `);

    return this.count(table);
  }

  /** Turn a DDL body into the `columns = {...}` struct `read_json` expects. */
  private columnStruct(ddl: string): string {
    const entries = ddl
      .split(',')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const [name, ...rest] = line.split(/\s+/);
        const type = rest.join(' ').replace(' NOT NULL', '');
        return `'${name}': '${type}'`;
      });

    return `{${entries.join(', ')}}`;
  }

  async count(table: string): Promise<number> {
    const reader = await this.connection.runAndReadAll(`SELECT count(*) AS n FROM ${table};`);
    const rows = reader.getRowObjects();
    return Number(rows[0]?.['n'] ?? 0);
  }

  /**
   * Classify owners whose mailing address sits outside Chester County.
   *
   * The in-county ZIP set is derived from parcels whose owner demonstrably lives at the property,
   * rather than from a hardcoded list. That calibrates itself from the data, survives ZIP
   * boundary changes, and cannot silently rot the way a literal list would.
   */
  async deriveOutOfAreaOwners(): Promise<number> {
    await this.connection.run(`
      CREATE OR REPLACE TEMP TABLE in_county_zips AS
      SELECT DISTINCT owner_mailing_zip AS zip
      FROM properties
      WHERE owner_occupied = TRUE AND owner_mailing_zip IS NOT NULL;
    `);

    await this.connection.run(`
      UPDATE properties
      SET owner_is_out_of_area = CASE
        WHEN owner_mailing_zip IS NULL THEN NULL
        WHEN owner_mailing_zip IN (SELECT zip FROM in_county_zips) THEN FALSE
        ELSE TRUE
      END;
    `);

    const reader = await this.connection.runAndReadAll(
      `SELECT count(*) AS n FROM properties WHERE owner_is_out_of_area = TRUE;`,
    );
    return Number(reader.getRowObjects()[0]?.['n'] ?? 0);
  }

  /** Roll permit counts back onto their parcels so property queries can filter on them. */
  async derivePermitRollup(): Promise<void> {
    await this.connection.run(`
      UPDATE properties AS p
      SET permit_count = COALESCE(agg.n, 0),
          has_permits  = COALESCE(agg.n, 0) > 0
      FROM (
        SELECT parcel_identifier, count(*) AS n
        FROM permits
        WHERE parcel_identifier IS NOT NULL
        GROUP BY parcel_identifier
      ) AS agg
      WHERE p.parcel_identifier = agg.parcel_identifier;
    `);

    await this.connection.run(`
      UPDATE properties
      SET permit_count = 0, has_permits = FALSE
      WHERE permit_count IS NULL;
    `);
  }

  /**
   * Apply county-published construction years, and the roof age derived from them.
   *
   * This is the one source that puts a real value in `built_year`. It runs before the synthetic
   * stage so those parcels can be excluded there: an authoritative basis, once set, is never
   * overwritten by a generated one.
   */
  async applyConstructionYears(rows: readonly ConstructionYear[]): Promise<number> {
    if (rows.length === 0) return 0;

    const file = path.join(this.shardDir, '_construction-years.ndjson').replaceAll('\\', '/');
    await writeFile(file, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');

    await this.connection.run(`
      CREATE OR REPLACE TEMP TABLE construction_years AS
      SELECT * FROM read_json(
        '${file}',
        format = 'newline_delimited',
        columns = {'parcel_identifier': 'VARCHAR', 'built_year': 'BIGINT'}
      );
    `);

    await this.connection.run(`
      UPDATE properties AS p
      SET built_year     = c.built_year,
          roof_age_years = date_part('year', current_date) - c.built_year,
          roof_age_basis = 'construction_year_proxy'
      FROM construction_years AS c
      WHERE p.parcel_identifier = c.parcel_identifier;
    `);

    // The matched count, not the input count. Not every construction UPI survives into the parcel
    // layer, and reporting what we sent rather than what landed would overstate coverage.
    const reader = await this.connection.runAndReadAll(
      `SELECT count(*) AS n FROM properties WHERE roof_age_basis = 'construction_year_proxy';`,
    );
    return Number(reader.getRowObjects()[0]?.['n'] ?? 0);
  }

  /**
   * Apply generated roof ages to the loaded properties.
   *
   * `built_year` is deliberately left untouched here — a generated value in a column consumers
   * read as assessor-sourced would be indistinguishable from fabrication, and the only rows that
   * carry one got it from `applyConstructionYears`. Only `roof_age_years` is set, always alongside
   * `roof_age_basis = 'synthetic'`, so a consumer can filter generated values out with a single
   * predicate.
   */
  async applySyntheticRoofAges(
    rows: readonly { parcel_identifier: string; roof_age_years: number }[],
  ): Promise<number> {
    if (rows.length === 0) return 0;

    const file = path.join(this.shardDir, '_roof-ages.ndjson').replaceAll('\\', '/');
    await writeFile(file, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');

    await this.connection.run(`
      CREATE OR REPLACE TEMP TABLE roof_ages AS
      SELECT * FROM read_json(
        '${file}',
        format = 'newline_delimited',
        columns = {'parcel_identifier': 'VARCHAR', 'roof_age_years': 'BIGINT'}
      );
    `);

    await this.connection.run(`
      UPDATE properties AS p
      SET roof_age_years = r.roof_age_years,
          roof_age_basis = 'synthetic'
      FROM roof_ages AS r
      WHERE p.parcel_identifier = r.parcel_identifier;
    `);

    const reader = await this.connection.runAndReadAll(
      `SELECT count(*) AS n FROM properties WHERE roof_age_basis = 'synthetic';`,
    );
    return Number(reader.getRowObjects()[0]?.['n'] ?? 0);
  }

  /** Flag properties whose permits name a contractor carrying a BBB rating. */
  async deriveBbbContractorFlag(): Promise<void> {
    await this.connection.run(`
      UPDATE properties AS p
      SET has_bbb_contractor = TRUE
      FROM (
        SELECT DISTINCT parcel_identifier
        FROM permits
        WHERE parcel_identifier IS NOT NULL AND contractor_bbb_rating IS NOT NULL
      ) AS b
      WHERE p.parcel_identifier = b.parcel_identifier;
    `);

    await this.connection.run(`
      UPDATE properties SET has_bbb_contractor = FALSE WHERE has_bbb_contractor IS NULL;
    `);
  }

  /**
   * Collapse multi-row parcels down to one row per UPI.
   *
   * Chester County publishes a feature per *polygon*, not per parcel, so a parcel divided by a
   * road or a stream arrives as several features that share a UPI and are otherwise identical —
   * observed as 2,131 rows across 645 UPIs, with only the OBJECTID differing. Left alone these
   * inflate every count, double-weight those parcels in radius results, and fail the publication
   * gate. This is the "reconcile duplicate entities across all uploaded datasets" step.
   *
   * The surviving row is chosen deterministically — geometry first, then lowest source id — so
   * two runs over unchanged upstream data produce byte-identical output.
   */
  async reconcileDuplicateParcels(): Promise<number> {
    const before = await this.count('properties');

    await this.connection.run(`
      CREATE OR REPLACE TABLE properties AS
      SELECT * EXCLUDE (_dedupe_rank)
      FROM (
        SELECT *, row_number() OVER (
          PARTITION BY parcel_identifier
          ORDER BY (latitude IS NULL), request_identifier
        ) AS _dedupe_rank
        FROM properties
      )
      WHERE _dedupe_rank = 1;
    `);

    return before - (await this.count('properties'));
  }

  /**
   * The publication gate mandated by the Oracle contract: the exported row count must equal the
   * number of distinct parcels, with no duplicate or null keys. A run that fails must not publish.
   */
  async runValidationGate(): Promise<ValidationGate> {
    const reader = await this.connection.runAndReadAll(`
      SELECT
        count(*)                                             AS row_count,
        count(DISTINCT parcel_identifier)                    AS distinct_parcels,
        count(*) - count(DISTINCT parcel_identifier)         AS duplicate_parcels,
        count(*) FILTER (WHERE parcel_identifier IS NULL)    AS null_parcels
      FROM properties;
    `);

    const row = reader.getRowObjects()[0] ?? {};
    const parquetRowCount = Number(row['row_count'] ?? 0);
    const distinctParcelCount = Number(row['distinct_parcels'] ?? 0);
    const duplicateParcelCount = Number(row['duplicate_parcels'] ?? 0);
    const nullParcelCount = Number(row['null_parcels'] ?? 0);

    const failures: string[] = [];
    if (duplicateParcelCount > 0) failures.push(`${duplicateParcelCount} duplicate parcel keys`);
    if (nullParcelCount > 0) failures.push(`${nullParcelCount} null parcel keys`);
    if (parquetRowCount === 0) failures.push('no rows to publish');

    return {
      parquetRowCount,
      distinctParcelCount,
      duplicateParcelCount,
      nullParcelCount,
      passed: failures.length === 0,
      failureReason: failures.length === 0 ? null : failures.join('; '),
    };
  }

  /** Export a table to a single Parquet file, matching the Elephant published layout. */
  async exportParquet(table: 'properties' | 'permits', outputPath: string): Promise<void> {
    await mkdir(path.dirname(outputPath), { recursive: true });
    const target = outputPath.replaceAll('\\', '/');

    await this.connection.run(`
      COPY (SELECT * FROM ${table})
      TO '${target}'
      (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 100000);
    `);
  }

  async query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
    const reader = await this.connection.runAndReadAll(sql);
    return reader.getRowObjects() as T[];
  }

  /** Remove NDJSON shards once they are loaded; the DuckDB file is the staging record. */
  async clearShards(): Promise<void> {
    await rm(this.shardDir, { recursive: true, force: true });
    await mkdir(this.shardDir, { recursive: true });
  }

  get databasePath(): string {
    return path.join(this.dataDir, 'chester.duckdb');
  }

  close(): void {
    this.connection.closeSync();
  }
}
