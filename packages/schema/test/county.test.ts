import { DuckDBInstance } from '@duckdb/node-api';
import { describe, expect, it } from 'vitest';

import { CHESTER, MUNICIPALITIES, municipalityViewSql } from '../src/county';

/**
 * The municipality lookup.
 *
 * Exercised through a real DuckDB rather than by inspecting the string, because the thing that
 * matters is that the statement runs and joins — a `VALUES` list with a quoting mistake or a
 * mismatched column type would pass any assertion made against the SQL text and fail the moment an
 * agent used it.
 */

async function query<T>(sql: string): Promise<T[]> {
  const connection = await (await DuckDBInstance.create(':memory:')).connect();
  await connection.run(municipalityViewSql());
  const reader = await connection.runAndReadAll(sql);
  return reader.getRowObjects() as T[];
}

describe('CHESTER', () => {
  it('keeps the slug and the stored name apart', () => {
    // The dataset uses both: `chester` is what a caller passes an MCP tool, `Chester` is what sits
    // in county_name. Collapsing them to one string is how the tools page's own examples break.
    expect(CHESTER.slug).toBe('chester');
    expect(CHESTER.name).toBe('Chester');
  });
});

describe('municipalityViewSql', () => {
  it('registers all 73 municipalities', async () => {
    // Chester County has 73, and the county's own layer returns exactly that many. A short list
    // would mean a truncated paste rather than a missing municipality.
    const rows = await query<{ n: number }>('SELECT count(*) AS n FROM municipalities');

    expect(Number(rows[0]?.n)).toBe(73);
    expect(MUNICIPALITIES).toHaveLength(73);
  });

  it('resolves code 1 to West Chester Borough', async () => {
    // The evaluator's exact failing query: "which properties are in West Chester". Code 1 is the
    // borough, and nothing in the dataset said so.
    const rows = await query<{ municipality_name: string }>(
      "SELECT municipality_name FROM municipalities WHERE municipality = '1'",
    );

    expect(rows[0]?.municipality_name).toBe('West Chester Borough');
  });

  it('keys on a string, so it joins against the property table', async () => {
    // properties.municipality is VARCHAR. An integer key here would produce a view that looks
    // correct and silently matches nothing.
    const rows = await query<{ t: string }>(
      'SELECT typeof(municipality) AS t FROM municipalities LIMIT 1',
    );

    expect(rows[0]?.t).toBe('VARCHAR');
  });

  it('covers every code the parcel layer can emit, with no duplicates', async () => {
    // The county numbers its municipalities 1..73 contiguously. A gap would leave parcels whose
    // municipality resolves to nothing after a join.
    const codes = MUNICIPALITIES.map((entry) => Number(entry.code)).sort((a, b) => a - b);

    expect(codes).toEqual(Array.from({ length: 73 }, (_, index) => index + 1));
    expect(new Set(MUNICIPALITIES.map((entry) => entry.name)).size).toBe(73);
  });
});
