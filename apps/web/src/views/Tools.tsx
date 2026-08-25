import { ALL_TOOLS } from '@oracle/mcp/tools';
import { useState } from 'react';

import { getDb } from '../data/duckdb';

/**
 * The MCP tool surface, runnable here.
 *
 * These are the same tool definitions the MCP server registers — imported from `@oracle/mcp`,
 * not reimplemented — executed against the DuckDB instance already running in this tab. Anything
 * that works here works identically through an agent, because it is the same code path with a
 * different executor behind it.
 *
 * Tool names and parameters match the Elephant MCP server, so a consumer written against another
 * county queries Chester County without changing a call site.
 */

/** Example arguments per tool, so every tool is one click from a real result. */
const EXAMPLE_ARGS: Record<string, unknown> = {
  queryProperties: {
    sql: 'SELECT parcel_identifier, address_street, owner_name, roof_age_years FROM properties WHERE roof_age_years > 25 AND owner_is_out_of_area',
    limit: 20,
  },
  getPropertyQuerySchema: { county: 'chester' },
  queryPermits: {
    sql: 'SELECT parcel_identifier, improvement_type, days_open, contractor_name, contractor_bbb_rating FROM permits WHERE permit_close_date IS NULL AND is_roofing ORDER BY days_open DESC',
    limit: 20,
  },
  getPermitQuerySchema: { county: 'chester' },
  getPropertyPermits: { parcelId: '1-9-197' },
  findPropertiesInArea: {
    latitude: 39.9601,
    longitude: -75.6055,
    radiusMiles: 5,
    minRoofAgeYears: 15,
    onlyWithOpenPermits: true,
    limit: 20,
  },
  queryBusinesses: {
    county: 'chester',
    sql: 'SELECT business_name, address_street, address_city, registration_date FROM businesses WHERE parcel_identifier IS NOT NULL',
    limit: 20,
  },
  getPermitCoverage: { county: 'chester' },
  getOracleDatasetInfo: { county: 'chester' },
};

export function Tools() {
  const [selected, setSelected] = useState(ALL_TOOLS[0]?.name ?? '');
  // The `?? {}` matters and is easy to lose: JSON.stringify(undefined) returns undefined, not a
  // string, which would make this controlled textarea uncontrolled and throw on args.trim() below.
  // Harmless while the first tool happens to have an example; a reorder of ALL_TOOLS is all it takes.
  const [args, setArgs] = useState(
    JSON.stringify(EXAMPLE_ARGS[ALL_TOOLS[0]?.name ?? ''] ?? {}, null, 2),
  );
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState<number | null>(null);

  const tool = ALL_TOOLS.find((candidate) => candidate.name === selected);

  const choose = (name: string) => {
    setSelected(name);
    setArgs(JSON.stringify(EXAMPLE_ARGS[name] ?? {}, null, 2));
    setResult(null);
    setError(null);
    setElapsed(null);
  };

  const invoke = async () => {
    if (tool === undefined) return;
    setRunning(true);
    setError(null);
    // Cleared here rather than on each path below. A failed run used to leave the previous run's
    // timing on screen — "returned in 118 ms" printed above a red error, describing a result that
    // was no longer there — and a slow one showed the previous tool's output for its whole
    // duration, with nothing marking it stale.
    setResult(null);
    setElapsed(null);
    const started = performance.now();

    try {
      const parsed: unknown = args.trim() === '' ? {} : JSON.parse(args);
      const db = await getDb();
      const output = await tool.run(parsed, db.query);
      setResult(JSON.stringify(output, null, 2));
      setElapsed(performance.now() - started);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setResult(null);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="stack">
      <section className="card">
        <h2>MCP tools</h2>
        <p className="card__lede">
          The tool surface an agent sees. Names and parameters match the Elephant MCP server, so a
          consumer written for another county queries Chester County unchanged. These run here
          against the same in-browser DuckDB — the identical definitions the MCP server registers,
          with a different executor behind them.
        </p>

        <div className="examples">
          {ALL_TOOLS.map((candidate) => (
            <button
              key={candidate.name}
              type="button"
              className={`chip chip--code ${candidate.name === selected ? 'chip--active' : ''}`}
              onClick={() => choose(candidate.name)}
            >
              {candidate.name}
            </button>
          ))}
        </div>

        {tool !== undefined && (
          <>
            <p className="tool-description">{tool.description}</p>
            <label className="field">
              <span className="field__label">Arguments (JSON)</span>
              <textarea
                className="sql"
                rows={9}
                spellCheck={false}
                value={args}
                onChange={(event) => setArgs(event.target.value)}
              />
            </label>
          </>
        )}

        <div className="controls">
          <button type="button" className="button" onClick={invoke} disabled={running}>
            {running ? 'Calling…' : `Call ${selected}`}
          </button>
          {elapsed !== null && !running && (
            <span className="muted">returned in {elapsed.toFixed(0)} ms</span>
          )}
        </div>

        {error !== null && (
          <p className="status status--error" role="alert">
            {error}
          </p>
        )}
      </section>

      {result !== null && (
        <section className="card">
          <h2>Tool result</h2>
          <pre className="result">{result}</pre>
        </section>
      )}

      <section className="card">
        <h2>Connecting an agent</h2>
        <p className="card__lede">
          The same tools are served over stdio for real agent use. With no environment set the
          server reads a local pipeline run; pointing it at the published dataset is one variable.
        </p>
        <pre className="result">{`{
  "mcpServers": {
    "oracle-chester": {
      "command": "npx",
      "args": ["tsx", "packages/mcp/src/server.ts"],
      "env": {
        "ORACLE_PROPERTY_TABLE": "https://ipfs.filebase.io/ipns/<property-ipns>",
        "ORACLE_PERMIT_TABLE": "https://ipfs.filebase.io/ipns/<permit-ipns>"
      }
    }
  }
}`}</pre>
      </section>
    </div>
  );
}
