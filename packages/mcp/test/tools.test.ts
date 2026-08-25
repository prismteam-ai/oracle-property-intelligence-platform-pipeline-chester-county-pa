import { describe, expect, it, vi } from 'vitest';

import {
  ALL_TOOLS,
  findPropertiesInArea,
  getOracleDatasetInfo,
  getPermitCoverage,
  getPermitQuerySchema,
  getPropertyPermits,
  getPropertyQuerySchema,
  queryProperties,
} from '../src/tools';

/** Capture the SQL a tool builds without touching a database. */
function recorder() {
  const calls: string[] = [];
  const execute = vi.fn<(sql: string) => Promise<Record<string, unknown>[]>>(async (sql) => {
    calls.push(sql);
    return [];
  });
  return { calls, execute };
}

describe('tool contract', () => {
  it('exposes the Elephant-compatible tool names, plus the one Chester extension', () => {
    // A consumer written against the Elephant MCP must be able to query this county without
    // changing a call site. Renaming any of these silently breaks that.
    expect(ALL_TOOLS.map((tool) => tool.name).sort()).toEqual([
      'findPropertiesInArea',
      'getOracleDatasetInfo',
      'getPermitCoverage',
      'getPermitQuerySchema',
      'getPropertyPermits',
      'getPropertyQuerySchema',
      'queryBusinesses',
      'queryPermits',
      'queryProperties',
    ]);
  });

  it('gives every tool a description an agent can route on', () => {
    for (const tool of ALL_TOOLS) {
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.title.length).toBeGreaterThan(0);
    }
  });
});

describe('queryProperties', () => {
  it('rejects anything that is not a SELECT or WITH', async () => {
    const { execute } = recorder();

    for (const sql of [
      'DROP TABLE properties',
      'UPDATE properties SET owner_name = NULL',
      'DELETE FROM permits',
    ]) {
      await expect(queryProperties.run({ sql }, execute)).rejects.toThrow(/Only SELECT and WITH/);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects stacked statements', async () => {
    const { execute } = recorder();
    await expect(
      queryProperties.run({ sql: 'SELECT 1; DROP TABLE properties' }, execute),
    ).rejects.toThrow(/single statement/);
    expect(execute).not.toHaveBeenCalled();
  });

  it('accepts a CTE', async () => {
    const { calls, execute } = recorder();
    await queryProperties.run({ sql: 'WITH x AS (SELECT 1) SELECT * FROM x' }, execute);
    expect(calls[0]).toContain('WITH x AS');
  });

  it('caps the row count even when the caller asks for more', async () => {
    const { calls, execute } = recorder();
    await queryProperties.run({ sql: 'SELECT 1', limit: 999_999 }, execute);
    expect(calls[0]).toContain('LIMIT 1000');
  });

  it('applies a default limit when none is given', async () => {
    const { calls, execute } = recorder();
    await queryProperties.run({ sql: 'SELECT 1' }, execute);
    expect(calls[0]).toContain('LIMIT 100');
  });
});

describe('getPropertyPermits', () => {
  it('escapes quotes in the parcel identifier', async () => {
    const { calls, execute } = recorder();
    await getPropertyPermits.run({ parcelId: "50-1-56' OR '1'='1" }, execute);

    // The apostrophe must be doubled, not left to terminate the literal early.
    expect(calls[0]).toContain("'50-1-56'' OR ''1''=''1'");
    expect(calls[0]).not.toMatch(/WHERE parcel_identifier = '50-1-56' OR/);
  });

  it('requires a parcel identifier', async () => {
    const { execute } = recorder();
    await expect(getPropertyPermits.run({}, execute)).rejects.toThrow(/parcelId/i);
  });
});

describe('findPropertiesInArea', () => {
  it('prefilters with a bounding box before computing distance', async () => {
    const { calls, execute } = recorder();
    await findPropertiesInArea.run(
      { latitude: 39.9601, longitude: -75.6055, radiusMiles: 5 },
      execute,
    );

    // Without the BETWEEN clauses DuckDB cannot skip row groups and every query becomes a full
    // scan of the whole county.
    expect(calls[0]).toContain('latitude BETWEEN');
    expect(calls[0]).toContain('longitude BETWEEN');
    expect(calls[0]).toContain('asin(sqrt(');
  });

  it('defaults the radius rather than producing an unbounded scan', async () => {
    const { calls, execute } = recorder();
    await findPropertiesInArea.run({ latitude: 39.9601, longitude: -75.6055 }, execute);
    expect(calls[0]).toContain('<= 5');
  });

  it('adds the open-permit filter only when asked', async () => {
    const { calls, execute } = recorder();

    await findPropertiesInArea.run({ latitude: 39.96, longitude: -75.6 }, execute);
    expect(calls[0]).not.toContain('permit_close_date IS NULL');

    await findPropertiesInArea.run(
      { latitude: 39.96, longitude: -75.6, onlyWithOpenPermits: true },
      execute,
    );
    expect(calls[1]).toContain('permit_close_date IS NULL');
  });

  it('rejects a non-numeric latitude instead of interpolating it into SQL', async () => {
    const { execute } = recorder();
    await expect(
      findPropertiesInArea.run({ latitude: '39.96 OR 1=1', longitude: -75.6 }, execute),
    ).rejects.toThrow(/latitude/i);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('county validation', () => {
  it('refuses a county the dataset does not serve, and names it', async () => {
    // Until this guard existed, `county` was accepted by all nine tools and read by none: a caller
    // asking for Montgomery received Chester rows with no error and no warning. Wrong data
    // returned confidently is harder to notice than a refusal.
    const { execute } = recorder();

    await expect(
      queryProperties.run({ county: 'montgomery', sql: 'SELECT 1' }, execute),
    ).rejects.toThrow(/serves Chester County only; received "montgomery"/);
  });

  it('refuses before building any SQL', async () => {
    // A refusal that still hit the database would have already done the wrong work.
    const { calls, execute } = recorder();

    await expect(
      queryProperties.run({ county: 'bucks', sql: 'SELECT 1' }, execute),
    ).rejects.toThrow(/bucks/);
    expect(execute).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('accepts the served county whatever the casing', async () => {
    // The slug is 'chester' and the stored county_name is 'Chester'. Comparing against the stored
    // form would reject the lowercase examples the tools page itself ships with.
    const { execute } = recorder();

    for (const county of ['chester', 'Chester', 'CHESTER']) {
      await expect(
        queryProperties.run({ county, sql: 'SELECT 1' }, execute),
      ).resolves.toBeDefined();
    }
  });

  it('guards the tools that take nothing but a county', async () => {
    // These four discard their input entirely — `run: async (_input, execute)` — so a per-tool
    // check would have skipped exactly the ones with no other argument to get wrong. The guard
    // sits in defineTool instead, which is the single place every input passes through.
    //
    // Shape is still validated first: a tool with a required `sql` rejects the missing field
    // before it reaches the county, which is the right order and why this list is the four.
    const { execute } = recorder();
    const countyOnly = [
      getPropertyQuerySchema,
      getPermitQuerySchema,
      getPermitCoverage,
      getOracleDatasetInfo,
    ];

    for (const tool of countyOnly) {
      await expect(tool.run({ county: 'delaware' }, execute)).rejects.toThrow(/delaware/);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('unknown arguments', () => {
  it('refuses a key it does not recognise rather than dropping it', async () => {
    // Zod strips unknown keys by default, so `countyFips` was silently removed, `county` fell to
    // its default, and Chester rows came back — a renamed argument walking straight past the
    // county guard. The realistic shape of the mistake is a caller using a different name for the
    // same idea, not a caller sending garbage.
    const { execute } = recorder();

    await expect(
      queryProperties.run({ countyFips: '42029', sql: 'SELECT 1' }, execute),
    ).rejects.toThrow(/unrecognized_keys|countyFips/i);
    expect(execute).not.toHaveBeenCalled();
  });

  it('publishes the same schema it validates against', async () => {
    // `.strict()` returns a new schema rather than mutating, so strictifying only at parse time
    // would advertise one contract to callers and enforce another.
    await expect(
      queryProperties.inputSchema.parseAsync({ sql: 'SELECT 1', nope: 1 }),
    ).rejects.toThrow(/unrecognized_keys|nope/i);
  });
});
