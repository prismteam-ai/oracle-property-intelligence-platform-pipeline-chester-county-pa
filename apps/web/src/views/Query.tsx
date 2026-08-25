import { useState } from 'react';

import { runUserQuery } from '../data/queries';

/**
 * A SQL console over the published dataset.
 *
 * This is the clearest demonstration that there is no query server: the statement typed here is
 * executed by DuckDB inside this tab, reading the Parquet file over HTTP byte ranges. Nothing is
 * sent anywhere, and answering it costs the host nothing.
 */

const EXAMPLES: { label: string; sql: string }[] = [
  {
    label: 'Roofs over 15 years within 5 miles of West Chester',
    sql: `SELECT parcel_identifier, address_street, owner_name, roof_age_years, roof_age_basis
FROM properties
WHERE roof_age_years > 15
  AND 3958.7613 * 2 * asin(sqrt(
        pow(sin(radians(latitude - 39.9601) / 2), 2)
      + cos(radians(39.9601)) * cos(radians(latitude))
      * pow(sin(radians(longitude - -75.6055) / 2), 2))) <= 5
ORDER BY roof_age_years DESC`,
  },
  {
    label: 'Longest-open permits with a named contractor',
    sql: `SELECT parcel_identifier, improvement_type, round(days_open / 365.0, 1) AS years_open,
       contractor_name, contractor_bbb_rating, provenance_tier
FROM permits
WHERE permit_close_date IS NULL AND contractor_name IS NOT NULL
ORDER BY days_open DESC`,
  },
  {
    label: 'Not sold in over 10 years, owner lives elsewhere',
    sql: `SELECT parcel_identifier, address_street, owner_name, owner_mailing_city,
       last_sale_date, assessed_value
FROM properties
WHERE last_sale_date < '2016-01-01'
  AND owner_is_out_of_area
ORDER BY last_sale_date`,
  },
  {
    label: 'Roof ages backed by a county-published year built',
    sql: `SELECT parcel_identifier, address_street, owner_name, built_year, roof_age_years,
       roof_age_basis
FROM properties
WHERE roof_age_basis = 'construction_year_proxy'
ORDER BY built_year, parcel_identifier`,
  },
  {
    label: 'Only source-backed records — nothing generated',
    sql: `SELECT source_system, provenance_tier, count(*) AS records
FROM permits
WHERE provenance_tier = 'authoritative'
GROUP BY 1, 2
ORDER BY records DESC`,
  },
];

export function Query() {
  const [sql, setSql] = useState(EXAMPLES[0]?.sql ?? '');
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState<number | null>(null);

  const execute = async () => {
    setRunning(true);
    setError(null);
    // Same reason as the MCP tools tab: a failed query used to keep the previous run's timing, so
    // the page rendered "0 rows in 118 ms" beside the error that replaced them.
    setRows(null);
    setElapsed(null);
    const started = performance.now();

    try {
      const result = await runUserQuery(sql);
      setRows(result);
      setElapsed(performance.now() - started);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setRows(null);
    } finally {
      setRunning(false);
    }
  };

  const columns = rows === null || rows.length === 0 ? [] : Object.keys(rows[0] ?? {});

  return (
    <div className="stack">
      <section className="card">
        <h2>Query layer</h2>
        <p className="card__lede">
          DuckDB runs in this browser tab and reads the published Parquet directly over HTTP range
          requests. There is no database server behind this page — closing the tab shuts the engine
          down.
        </p>

        <div className="examples">
          {EXAMPLES.map((example) => (
            <button
              key={example.label}
              type="button"
              className="chip"
              onClick={() => setSql(example.sql)}
            >
              {example.label}
            </button>
          ))}
        </div>

        <textarea
          className="sql"
          value={sql}
          spellCheck={false}
          rows={10}
          onChange={(event) => setSql(event.target.value)}
        />

        <div className="controls">
          <button type="button" className="button" onClick={execute} disabled={running}>
            {running ? 'Running…' : 'Run query'}
          </button>
          {elapsed !== null && !running && (
            <span className="muted">
              {rows?.length ?? 0} rows in {elapsed.toFixed(0)} ms
            </span>
          )}
        </div>

        {error !== null && (
          <p className="status status--error" role="alert">
            {error}
          </p>
        )}
      </section>

      {rows !== null && rows.length > 0 && (
        <section className="card">
          <h2>Result</h2>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column} className="mono">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index}>
                    {columns.map((column) => (
                      <td key={column} className={typeof row[column] === 'number' ? 'num' : ''}>
                        {row[column] === null || row[column] === undefined ? (
                          <span className="muted">null</span>
                        ) : (
                          String(row[column])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {rows !== null && rows.length === 0 && (
        <p className="status status--empty">Query returned no rows.</p>
      )}
    </div>
  );
}
