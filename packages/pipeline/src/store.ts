import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import {
  permitContentColumns,
  type BusinessRecord,
  type PermitRecord,
  type PropertyRecord,
  type ValidationGate,
} from '@oracle/schema';

import { deltaSql, type DeltaOutcome, type DeltaRequest } from './delta';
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

const BUSINESS_DDL = `
  business_id               VARCHAR NOT NULL,
  business_name             VARCHAR NOT NULL,
  filing_number             VARCHAR NOT NULL,
  registration_type         VARCHAR,
  registration_date         VARCHAR,
  address_street            VARCHAR,
  address_city              VARCHAR,
  address_state             VARCHAR,
  address_zip               VARCHAR,
  latitude                  DOUBLE,
  longitude                 DOUBLE,
  county_name               VARCHAR NOT NULL,
  parcel_identifier         VARCHAR,
  officer_names             VARCHAR,
  officer_count             BIGINT,
  source_system             VARCHAR NOT NULL,
  provenance_tier           VARCHAR NOT NULL,
  source_url                VARCHAR,
  source_fetched_at         VARCHAR,
  ingest_run_id             VARCHAR NOT NULL
`;

/** The three staged tables. Each is exported as its own Parquet artifact. */
export type StagedTable = 'properties' | 'permits' | 'businesses';

const DDL_BY_TABLE: Record<StagedTable, string> = {
  properties: PROPERTY_DDL,
  permits: PERMIT_DDL,
  businesses: BUSINESS_DDL,
};

/**
 * How close a parcel must be to a business's geocode to be considered the same place.
 *
 * Chosen by measurement, not by feel: it is where the number of businesses with exactly one parcel
 * nearby peaks, at 25,168 of 97,516.
 */
const BUSINESS_PARCEL_RADIUS_METRES = 50;

/** What one pass of the permit reconciler collapsed, and how much of it was lossless. */
export interface PermitReconciliation {
  /** Rows removed. */
  collapsed: number;
  /** Groups whose rows disagreed on a content column, so collapsing them discarded a real value. */
  divergentGroups: number;
}

/** Quote a column list for interpolation. Names come from the schema, never from input. */
const columnList = (columns: readonly string[]): string =>
  columns.map((column) => `"${column}"`).join(', ');

/**
 * How many of a row's content columns are populated.
 *
 * Summed CASE expressions rather than `len(list_filter([...]))`: the columns are of mixed type and
 * DuckDB will not build a list from them.
 */
const completenessExpression = (columns: readonly string[]): string =>
  columns.map((column) => `(CASE WHEN "${column}" IS NULL THEN 0 ELSE 1 END)`).join(' + ');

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
    await connection.run(`CREATE OR REPLACE TABLE businesses (${BUSINESS_DDL});`);

    return new OracleStore(connection, options.dataDir, shardDir);
  }

  /** Write one batch of records to a shard on disk. */
  async writeShard(
    table: StagedTable,
    index: number,
    records: readonly (PropertyRecord | PermitRecord | BusinessRecord)[],
  ): Promise<void> {
    if (records.length === 0) return;

    const file = path.join(this.shardDir, `${table}-${String(index).padStart(5, '0')}.ndjson`);
    const body = records.map((record) => JSON.stringify(record)).join('\n');
    await writeFile(file, `${body}\n`, 'utf8');
  }

  /** Bulk-load every shard for a table. Returns the row count loaded. */
  async loadShards(table: StagedTable): Promise<number> {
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
        columns = ${this.columnStruct(DDL_BY_TABLE[table])}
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
   * Resolve each business to the parcel it sits on.
   *
   * Matched on coordinates, not on address, because addresses cannot be matched here. The parcel
   * layer publishes `address_street` and nothing else — `address_city` and `address_zip` are null
   * on all 193,232 rows — and it writes `721 N FRANKLIN ST` where the registry writes
   * `835 West Chester Pike, Second Floor`. Joining those would need full address standardisation,
   * and standardising two files into agreement is a good way to manufacture matches that are not
   * there. Both sides are already geocoded: 193,015 parcels and 97,516 businesses carry
   * coordinates, so geography is the key they genuinely share.
   *
   * **Only when exactly one parcel is within 50 metres.** A parcel's coordinate is its polygon
   * centroid and a business's is its street geocode, so "nearest" is not the same claim as "on".
   * Measured over the county: 70,558 businesses have a nearest parcel inside 50 m, but only 25,168
   * have just one — and taking the nearest of several would attach a named business to a
   * neighbour's parcel, which is worse than leaving it unplaced. 50 m is where the unambiguous
   * count peaks; at 25 m it falls to 16,778 as rural matches drop out, and at 100 m to 12,667 as
   * suburban ones acquire a second candidate.
   *
   * An unmatched business is still published with a null parcel, exactly as an unmatched permit is.
   */
  async resolveBusinessParcels(): Promise<number> {
    // Equirectangular metres rather than haversine: at county scale the difference is centimetres,
    // and the grid predicate has already bounded the candidates to about a hundred.
    await this.connection.run(`
      CREATE OR REPLACE TEMP TABLE business_parcel_candidates AS
      WITH b AS (
        SELECT business_id, latitude AS blat, longitude AS blon
        FROM businesses WHERE latitude IS NOT NULL AND longitude IS NOT NULL
      ),
      p AS (
        SELECT parcel_identifier, latitude AS plat, longitude AS plon
        FROM properties WHERE latitude IS NOT NULL AND longitude IS NOT NULL
      )
      SELECT b.business_id, p.parcel_identifier,
             111320.0 * sqrt(
               power(b.blat - p.plat, 2) +
               power((b.blon - p.plon) * cos(radians(b.blat)), 2)
             ) AS metres
      FROM b JOIN p
        -- Grid predicate first: a cross join of 97,516 businesses against 193,015 parcels is
        -- eighteen billion pairs, where bucketing to a ~110 m cell leaves about two million.
        ON round(b.blat, 3) BETWEEN round(p.plat, 3) - 0.001 AND round(p.plat, 3) + 0.001
       AND round(b.blon, 3) BETWEEN round(p.plon, 3) - 0.001 AND round(p.plon, 3) + 0.001;
    `);

    await this.connection.run(`
      UPDATE businesses AS b
      SET parcel_identifier = m.parcel_identifier
      FROM (
        SELECT business_id, any_value(parcel_identifier) AS parcel_identifier
        FROM business_parcel_candidates
        WHERE metres <= ${BUSINESS_PARCEL_RADIUS_METRES}
        GROUP BY business_id
        HAVING count(DISTINCT parcel_identifier) = 1
      ) AS m
      WHERE b.business_id = m.business_id;
    `);

    await this.connection.run(`DROP TABLE IF EXISTS business_parcel_candidates;`);

    const [matched] = await this.query<{ matched: number }>(
      `SELECT count(*) AS matched FROM businesses WHERE parcel_identifier IS NOT NULL;`,
    );
    return Number(matched?.matched ?? 0);
  }

  /**
   * Flag parcels a registered business sits at.
   *
   * `has_sunbiz_tenant` is an Elephant column named after Florida's Sunbiz, because the published
   * schema was read off Florida counties. What it asks is whether a registered business occupies
   * the address, and the registry that answers it differs by state — here it is the Pennsylvania
   * Department of State. Populating it rather than adding a Chester extension called
   * `has_registered_business` is the same conformance rule the other 37 columns follow: a consumer
   * asking a standard question should not need a non-standard column name to ask it here.
   *
   * It was null on all 193,232 rows until this ran, which is the state a column is in when nothing
   * writes it.
   */
  async deriveSunbizTenantFlag(): Promise<number> {
    await this.connection.run(`
      UPDATE properties AS p
      SET has_sunbiz_tenant = TRUE
      FROM (SELECT DISTINCT parcel_identifier FROM businesses WHERE parcel_identifier IS NOT NULL) AS b
      WHERE p.parcel_identifier = b.parcel_identifier;
    `);

    await this.connection.run(`
      UPDATE properties SET has_sunbiz_tenant = FALSE WHERE has_sunbiz_tenant IS NULL;
    `);

    const [flagged] = await this.query<{ flagged: number }>(
      `SELECT count(*) AS flagged FROM properties WHERE has_sunbiz_tenant;`,
    );
    return Number(flagged?.flagged ?? 0);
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
   * Collapse permits the county publishes more than once.
   *
   * The EnerGov well and sewage layers repeat a permit as several features exactly as the parcel
   * layer repeats a parcel — observed as 1,249 excess rows across 1,100 permit ids, one of them
   * carrying **31 copies of a single permit**. Nothing collapsed them, so every permit count was
   * overstated and a parcel with twelve identical open permits reached the CRM as twelve leads.
   * This is the other half of "reconcile duplicate entities across all uploaded datasets"; only
   * properties had it.
   *
   * The parcel reconciler tiebreaks on `request_identifier`, which the permit table does not have
   * — permits carry no source row id at all. Completeness then content hash is used instead: it is
   * total, it needs no column that does not exist, and preferring the fuller row means a row
   * carrying a contractor beats one that omits it. Determinism matters for the same reason it does
   * for parcels — without it two runs over identical data produce different bytes and every
   * downstream CID churns for nothing.
   *
   * `divergentGroups` is reported rather than swallowed. 1,066 of the groups are byte-identical
   * and collapsing them loses nothing; the remaining 34 disagree on `contractor_name`, where the
   * county attributes one permit to two parties, and collapsing those discards a real name on the
   * one field the roofing CRM exists to surface. A count that hid that would be the lie of
   * omission this dataset avoids everywhere else.
   */
  async reconcilePermitDuplicates(): Promise<PermitReconciliation> {
    const before = await this.count('permits');
    const digest = `hash(${columnList(permitContentColumns)})`;

    const [divergence] = await this.query<{ divergent_groups: number }>(`
      SELECT count(*) AS divergent_groups
      FROM (
        SELECT property_improvement_id
        FROM permits
        GROUP BY property_improvement_id
        HAVING count(*) > 1 AND count(DISTINCT ${digest}) > 1
      );
    `);

    await this.connection.run(`
      CREATE OR REPLACE TABLE permits AS
      SELECT * EXCLUDE (_dedupe_rank)
      FROM (
        SELECT *, row_number() OVER (
          PARTITION BY property_improvement_id
          ORDER BY ${completenessExpression(permitContentColumns)} DESC, ${digest}
        ) AS _dedupe_rank
        FROM permits
      )
      WHERE _dedupe_rank = 1;
    `);

    return {
      collapsed: before - (await this.count('permits')),
      divergentGroups: Number(divergence?.divergent_groups ?? 0),
    };
  }

  /**
   * The publication gate mandated by the Oracle contract: the exported row count must equal the
   * number of distinct parcels, with no duplicate or null keys. A run that fails must not publish.
   *
   * It now covers permits on the same terms. The gate looked only at properties, which is why a
   * permit table with 1,249 duplicate keys passed it on every one of the first six runs.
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

    const permitReader = await this.connection.runAndReadAll(`
      SELECT
        count(*)                                                   AS row_count,
        count(DISTINCT property_improvement_id)                    AS distinct_improvements,
        count(*) - count(DISTINCT property_improvement_id)          AS duplicate_improvements
      FROM permits;
    `);

    const row = reader.getRowObjects()[0] ?? {};
    const permitRow = permitReader.getRowObjects()[0] ?? {};
    const parquetRowCount = Number(row['row_count'] ?? 0);
    const distinctParcelCount = Number(row['distinct_parcels'] ?? 0);
    const duplicateParcelCount = Number(row['duplicate_parcels'] ?? 0);
    const nullParcelCount = Number(row['null_parcels'] ?? 0);
    const permitRowCount = Number(permitRow['row_count'] ?? 0);
    const distinctImprovementCount = Number(permitRow['distinct_improvements'] ?? 0);
    const duplicateImprovementCount = Number(permitRow['duplicate_improvements'] ?? 0);

    const failures: string[] = [];
    if (duplicateParcelCount > 0) failures.push(`${duplicateParcelCount} duplicate parcel keys`);
    if (nullParcelCount > 0) failures.push(`${nullParcelCount} null parcel keys`);
    if (parquetRowCount === 0) failures.push('no rows to publish');
    if (duplicateImprovementCount > 0) {
      failures.push(`${duplicateImprovementCount} duplicate permit keys`);
    }

    return {
      parquetRowCount,
      distinctParcelCount,
      duplicateParcelCount,
      nullParcelCount,
      permitRowCount,
      distinctImprovementCount,
      duplicateImprovementCount,
      passed: failures.length === 0,
      failureReason: failures.length === 0 ? null : failures.join('; '),
    };
  }

  /**
   * Diff a staged table against the previous run's Parquet.
   *
   * Three things are checked before the join, and each turns a wrong number into a stated one.
   * A missing Parquet is the honest first run — and also the run after a failed gate, since the
   * gate is what decides whether an export happens at all. A Parquet written before a column
   * existed cannot be hashed over that column, and binding against it would fail the run rather
   * than the diff. A baseline whose identity column repeats multiplies every row in the join, so
   * the counts would come back plausible and inflated, which is the worst of the three.
   *
   * None of them throw. A run that cannot measure its own change is still a run worth publishing;
   * it just has to say that is what happened, which is what `baselineSkippedReason` carries into
   * the notes.
   */
  async diffAgainstParquet(request: DeltaRequest): Promise<DeltaOutcome> {
    const parquet = request.parquetPath.replaceAll('\\', '/');
    const skipped = (reason: string): DeltaOutcome => ({
      bySource: new Map(),
      baselineSkippedReason: reason,
    });

    if (!(await stat(request.parquetPath).catch(() => null))) {
      return skipped(
        `no previous ${request.table} artifact, so change could not be measured against a baseline`,
      );
    }

    const described = await this.query<{ column_name: string }>(
      `DESCRIBE SELECT * FROM read_parquet('${parquet}');`,
    );
    const present = new Set(described.map((column) => column.column_name));
    const missing = request.hashColumns.filter((column) => !present.has(column));

    if (missing.length > 0) {
      return skipped(
        `the previous ${request.table} artifact predates ${missing.join(', ')}, so change could ` +
          `not be measured against it rather than being diffed against a different shape`,
      );
    }

    const [uniqueness] = await this.query<{ repeated: number }>(`
      SELECT count(*) - count(DISTINCT "${request.identityColumn}") AS repeated
      FROM read_parquet('${parquet}');
    `);
    const repeated = Number(uniqueness?.repeated ?? 0);

    if (repeated > 0) {
      return skipped(
        `the previous ${request.table} artifact repeats ${request.identityColumn} on ${repeated} ` +
          `rows, which would multiply the comparison, so change could not be measured against it`,
      );
    }

    const rows = await this.query<Record<string, unknown>>(deltaSql(request));

    return {
      bySource: new Map(
        rows.map((row) => [
          String(row['source_system']),
          {
            inserted: Number(row['inserted'] ?? 0),
            updated: Number(row['updated'] ?? 0),
            unchanged: Number(row['unchanged'] ?? 0),
            removed: Number(row['removed'] ?? 0),
          },
        ]),
      ),
      baselineSkippedReason: null,
    };
  }

  /** Export a table to a single Parquet file, matching the Elephant published layout. */
  async exportParquet(table: StagedTable, outputPath: string): Promise<void> {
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
