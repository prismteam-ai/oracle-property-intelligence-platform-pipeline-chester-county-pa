import { CHESTER } from '@oracle/schema';
import { z } from 'zod';

/**
 * The MCP tool contract for the Chester County dataset.
 *
 * Tool names and parameter shapes mirror the Elephant MCP server so an existing consumer — an
 * agent, or the roofing CRM — can query Chester County without changing a line of code or a field
 * name. That is the point of conforming to the published query-table schema: the data model does
 * not have to change for a new county to appear.
 *
 * Deliberately transport-agnostic. A tool is a name, an input schema, and a function from
 * arguments to SQL; how that SQL is executed and how the result reaches a caller is the
 * transport's problem. The stdio server runs them through DuckDB in Node; the web app runs the
 * same definitions through DuckDB-WASM in the browser. One contract, verified two ways.
 */

/** Executes read-only SQL and returns rows. Implemented per transport. */
export type QueryExecutor = (sql: string) => Promise<Record<string, unknown>[]>;

/** A registered tool, with its input already narrowed to `unknown` at the transport boundary. */
export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  run: (input: unknown, execute: QueryExecutor) => Promise<unknown>;
}

interface ToolSpec<TInput extends z.ZodObject<z.ZodRawShape>> {
  name: string;
  title: string;
  description: string;
  inputSchema: TInput;
  run: (input: z.infer<TInput>, execute: QueryExecutor) => Promise<unknown>;
}

/**
 * Define a tool with its handler typed against its own schema.
 *
 * The returned tool parses its input before running, so validation lives with the tool rather
 * than being repeated by every transport — and a transport that forgets to validate cannot
 * silently pass a malformed argument through to SQL construction.
 *
 * The wrapper is `async` deliberately. Parsing throws on invalid input, and a synchronous throw
 * from a function that otherwise returns a promise forces every caller to wrap it in both
 * `try/catch` and `.catch()`. Being async makes every failure a rejection, so one error path
 * handles all of them.
 */
function defineTool<TInput extends z.ZodObject<z.ZodRawShape>>(
  spec: ToolSpec<TInput>,
): ToolDefinition {
  // Strict, so an unknown key is refused rather than dropped. Zod strips by default, which meant a
  // caller sending `countyFips` instead of `county` had the key silently removed, `county` fell to
  // its default, and Chester rows came back — walking straight past the guard below. A renamed or
  // mistyped argument should fail loudly; that is the whole point of validating at the boundary.
  //
  // Applied once to a local and used for both the advertised schema and the parse. `.strict()`
  // returns a new schema rather than mutating, so strictifying only at parse time would publish
  // one contract to callers and enforce a different one.
  const inputSchema = spec.inputSchema.strict();

  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    inputSchema,
    run: async (input, execute) => {
      const parsed = inputSchema.parse(input ?? {});
      assertServedCounty(parsed);
      return spec.run(parsed as z.infer<TInput>, execute);
    },
  };
}

/** Hard ceiling on rows returned to a caller, matching the Elephant server's own cap. */
const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 100;

const clampLimit = (limit: number | undefined): number =>
  Math.min(Math.max(1, limit ?? DEFAULT_LIMIT), MAX_LIMIT);

/**
 * Accept a single read-only statement and nothing else.
 *
 * This checks the statement's *shape* — one statement, and it begins as a query. It deliberately
 * does not police what a SELECT may reach, because it cannot: DuckDB's readers are table
 * functions, so `SELECT * FROM read_text('/etc/passwd')` is a well-formed SELECT and any
 * blocklist of function names is enumerable and rots.
 *
 * What a statement is allowed to touch is enforced one layer down, by `restrictFilesystem` in
 * `duckdb.ts`, which takes the local filesystem away from the connection entirely. That is the
 * control. This function exists to turn a malformed or multi-statement request into a clear
 * refusal rather than a confusing engine error.
 */
function assertReadOnly(sql: string): string {
  const trimmed = sql.trim().replace(/;\s*$/, '');

  if (!/^(select|with)\b/i.test(trimmed)) {
    throw new Error('Only SELECT and WITH statements are permitted.');
  }
  if (trimmed.includes(';')) {
    throw new Error('Only a single statement may be submitted.');
  }
  return trimmed;
}

/** Escape a value for safe interpolation into a string literal. */
const quote = (value: string): string => `'${value.replaceAll("'", "''")}'`;

const countySchema = z
  .string()
  .default(CHESTER.slug)
  .describe(`County slug. This dataset serves "${CHESTER.slug}" and refuses anything else.`);

/**
 * Refuse a county this server does not serve.
 *
 * Every tool takes a `county` and, until now, not one of them read it: a caller asking for
 * `montgomery` received Chester rows with no error and no warning, which is the worst of the three
 * available behaviours. Wrong data returned confidently is harder to notice than an empty result
 * and far harder than a refusal.
 *
 * Checked in `defineTool` rather than in each tool because that is the one place every input passes
 * through, and a guard that has to be remembered nine times is a guard that will be forgotten once.
 *
 * Compared case-insensitively against the slug, not against `county_name`. The stored value is
 * `'Chester'` and the slug is `'chester'`; validating against the stored form would reject the
 * lowercase examples the tools page ships with.
 */
function assertServedCounty(input: unknown): void {
  const county = (input as { county?: unknown } | null)?.county;

  if (typeof county === 'string' && county.toLowerCase() !== CHESTER.slug) {
    throw new Error(
      `This dataset serves ${CHESTER.name} County only; received "${county}". ` +
        `Fallback counties are documented in docs/source-constraints.md.`,
    );
  }
}

/** Great-circle distance in miles, as a SQL expression. */
function distanceExpression(latitude: number, longitude: number): string {
  return `3958.7613 * 2 * asin(sqrt(
    pow(sin(radians(latitude - ${latitude}) / 2), 2)
    + cos(radians(${latitude})) * cos(radians(latitude))
    * pow(sin(radians(longitude - ${longitude}) / 2), 2)))`;
}

export const queryProperties = defineTool({
  name: 'queryProperties',
  title: 'Query properties',
  description:
    'Run a read-only SQL SELECT against the Chester County property query table. The table is ' +
    'named "properties". Call getPropertyQuerySchema first to see available columns.',
  inputSchema: z.object({
    county: countySchema,
    sql: z.string().describe('A single SELECT or WITH statement against the "properties" view.'),
    limit: z
      .number()
      .int()
      .optional()
      .describe(`Row cap, default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}.`),
  }),
  run: async (input, execute) => {
    const sql = assertReadOnly(input.sql);
    return execute(`SELECT * FROM (${sql}) AS _q LIMIT ${clampLimit(input.limit)}`);
  },
});

export const getPropertyQuerySchema = defineTool({
  name: 'getPropertyQuerySchema',
  title: 'Get property query schema',
  description:
    'Column names and types of the property query table, plus the provenance columns that ' +
    'distinguish sourced from generated values.',
  inputSchema: z.object({ county: countySchema }),
  run: async (_input, execute) => execute('DESCRIBE SELECT * FROM properties'),
});

export const queryPermits = defineTool({
  name: 'queryPermits',
  title: 'Query permits',
  description:
    'Run a read-only SQL SELECT against the permit query table, named "permits". Elephant calls ' +
    'these property improvements. Includes both county-sourced and generated roofing permits; ' +
    'filter on provenance_tier to separate them.',
  inputSchema: z.object({
    county: countySchema,
    sql: z.string().describe('A single SELECT or WITH statement against the "permits" view.'),
    limit: z.number().int().optional(),
  }),
  run: async (input, execute) => {
    const sql = assertReadOnly(input.sql);
    return execute(`SELECT * FROM (${sql}) AS _q LIMIT ${clampLimit(input.limit)}`);
  },
});

export const getPermitQuerySchema = defineTool({
  name: 'getPermitQuerySchema',
  title: 'Get permit query schema',
  description: 'Column names and types of the permit query table.',
  inputSchema: z.object({ county: countySchema }),
  run: async (_input, execute) => execute('DESCRIBE SELECT * FROM permits'),
});

/**
 * The one tool beyond the Elephant eight.
 *
 * Named and shaped exactly like `queryProperties` and `queryPermits` so it reads as part of the
 * same surface, and added rather than substituted: the eight Elephant names keep their meaning, a
 * consumer written against them needs no change, and this is the superset. The same rule the
 * property table's twelve extension columns follow.
 */
export const queryBusinesses = defineTool({
  name: 'queryBusinesses',
  title: 'Query registered businesses',
  description:
    'Run a read-only SQL SELECT against the Chester County registered-business table, sourced ' +
    'from the PA Department of State. The table is named "businesses". A registration proves a ' +
    'business was formed at an address, not that it trades there today.',
  inputSchema: z.object({
    county: countySchema,
    sql: z.string().describe('A single SELECT or WITH statement against the "businesses" view.'),
    limit: z
      .number()
      .int()
      .optional()
      .describe(`Row cap, default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}.`),
  }),
  run: async (input, execute) => {
    const sql = assertReadOnly(input.sql);
    return execute(`SELECT * FROM (${sql}) AS _q LIMIT ${clampLimit(input.limit)}`);
  },
});

export const getPropertyPermits = defineTool({
  name: 'getPropertyPermits',
  title: 'Get permits for a parcel',
  description:
    'All permits recorded against one parcel, newest first, with open duration, contractor and ' +
    'provenance.',
  inputSchema: z.object({
    parcelId: z.string().describe('Parcel identifier (UPI), e.g. "50-1-56".'),
    county: countySchema,
  }),
  run: async (input, execute) =>
    execute(`
      SELECT permit_number, improvement_type, improvement_status, opened_date, permit_close_date,
             days_open, contractor_name, contractor_bbb_rating, is_roofing, provenance_tier,
             source_system
      FROM permits
      WHERE parcel_identifier = ${quote(input.parcelId)}
      ORDER BY opened_date DESC
      LIMIT ${MAX_LIMIT}
    `),
});

export const findPropertiesInArea = defineTool({
  name: 'findPropertiesInArea',
  title: 'Find properties within a radius',
  description:
    'Properties within a radius of a point, optionally filtered by minimum roof age and whether ' +
    'they carry an open permit. Roof age may be generated — check roof_age_basis.',
  inputSchema: z.object({
    latitude: z.number(),
    longitude: z.number(),
    radiusMiles: z.number().positive().default(5),
    minRoofAgeYears: z.number().int().optional(),
    onlyWithOpenPermits: z.boolean().optional(),
    county: countySchema,
    limit: z.number().int().optional(),
  }),
  run: async (input, execute) => {
    const { latitude, longitude, radiusMiles } = input;

    // Bounding box first so DuckDB can skip row groups in the Parquet with cheap range
    // comparisons; the haversine term then trims the box's corners back to a true circle.
    const latDelta = radiusMiles / 69.0;
    const lonDelta = radiusMiles / (69.0 * Math.max(0.01, Math.cos((latitude * Math.PI) / 180)));
    const distance = distanceExpression(latitude, longitude);

    const filters = [
      `latitude BETWEEN ${latitude - latDelta} AND ${latitude + latDelta}`,
      `longitude BETWEEN ${longitude - lonDelta} AND ${longitude + lonDelta}`,
      `${distance} <= ${radiusMiles}`,
    ];
    if (input.minRoofAgeYears !== undefined) {
      filters.push(`roof_age_years >= ${Math.round(input.minRoofAgeYears)}`);
    }
    if (input.onlyWithOpenPermits === true) {
      filters.push(
        `parcel_identifier IN (SELECT parcel_identifier FROM permits WHERE permit_close_date IS NULL)`,
      );
    }

    return execute(`
      SELECT parcel_identifier, address_street, owner_name, owner_is_out_of_area,
             latitude, longitude, roof_age_years, roof_age_basis, assessed_value,
             last_sale_date, permit_count, round(${distance}, 2) AS distance_miles
      FROM properties
      WHERE ${filters.join(' AND ')}
      ORDER BY distance_miles
      LIMIT ${clampLimit(input.limit)}
    `);
  },
});

export const getPermitCoverage = defineTool({
  name: 'getPermitCoverage',
  title: 'Get permit coverage by source',
  description:
    'Permit counts grouped by source system and provenance, with date ranges — so an answer can ' +
    'be qualified by what the dataset actually covers rather than assuming full coverage.',
  inputSchema: z.object({ county: countySchema }),
  run: async (_input, execute) =>
    execute(`
      SELECT source_system, provenance_tier, count(*) AS permits,
             count(*) FILTER (WHERE permit_close_date IS NULL) AS open_permits,
             min(opened_date) AS earliest_opened, max(opened_date) AS latest_opened
      FROM permits
      GROUP BY 1, 2
      ORDER BY permits DESC
    `),
});

export const getOracleDatasetInfo = defineTool({
  name: 'getOracleDatasetInfo',
  title: 'Get dataset coverage',
  description:
    'What this dataset contains and where each part came from, including which requested signals ' +
    'have no lawful public source and are therefore generated.',
  inputSchema: z.object({ county: countySchema }),
  run: async (input, execute) => {
    const [properties] = await execute(`
      SELECT count(*) AS properties, count(latitude) AS geocoded,
             count(*) FILTER (WHERE roof_age_basis = 'synthetic') AS generated_roof_ages,
             max(source_fetched_at) AS last_collected
      FROM properties
    `);
    const bySource = await execute(`
      SELECT source_system, provenance_tier, count(*) AS records FROM permits GROUP BY 1, 2
      ORDER BY records DESC
    `);
    const [businesses] = await execute(`
      SELECT count(*) AS businesses,
             count(*) FILTER (WHERE parcel_identifier IS NOT NULL) AS placed_on_a_parcel
      FROM businesses
    `);

    return {
      // Echoed rather than hardcoded: the response should describe what was asked for, and the
      // guard above has already established it is a county this dataset serves.
      county: input.county,
      state: 'PA',
      properties,
      permitsBySource: bySource,
      businesses,
      unavailableSources: [
        {
          signal: 'Municipal roofing permits',
          reason: 'Issued municipally; the county issues none and portals disallow automation.',
        },
        {
          signal: 'Contractor registry (HICPA)',
          reason: 'State registry rejects non-browser clients; no API or bulk export.',
        },
        { signal: 'BBB ratings', reason: 'No public API; terms prohibit automated collection.' },
        {
          signal: 'Year built',
          reason:
            'Absent from the assessment roll. Published only by the Planning Commission for ' +
            '7,102 new-construction parcels (2018-2022); null elsewhere, never generated.',
        },
      ],
      // provenance_tier is a record-level tier, not a field-level one. Saying so here matters:
      // a consumer that filters properties on it and believes the result is source-backed gets
      // generated roof ages without any signal that it happened.
      note:
        `provenance_tier describes where a RECORD came from, not every field in it. ` +
        `Every property row is "authoritative" because the parcel is, even when its roof ` +
        `age is generated — so filtering properties on provenance_tier will NOT give you ` +
        `source-backed roof ages. Use roof_age_basis <> 'synthetic' for that. On permits ` +
        `the two agree: provenance_tier = "synthetic" means a generated permit, contractor ` +
        `and BBB rating.`,
    };
  },
});

export const ALL_TOOLS: ToolDefinition[] = [
  queryProperties,
  getPropertyQuerySchema,
  queryPermits,
  getPermitQuerySchema,
  queryBusinesses,
  getPropertyPermits,
  findPropertiesInArea,
  getPermitCoverage,
  getOracleDatasetInfo,
];
