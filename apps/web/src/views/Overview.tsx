import type { PipelineRun } from '@oracle/schema';

import { AsyncBoundary } from '../components/Async';
import { loadRunLedger } from '../data/ledger';
import { getDatasetSummary } from '../data/queries';
import { useAsync } from '../hooks/useAsync';

const number = (value: number) => value.toLocaleString('en-US');

function Stat({ value, label, note }: { value: string; label: string; note?: string }) {
  return (
    <div className="stat">
      <span className="stat__value">{value}</span>
      <span className="stat__label">{label}</span>
      {note !== undefined && <span className="stat__note">{note}</span>}
    </div>
  );
}

function RunDetail({ run }: { run: PipelineRun }) {
  const started = new Date(run.startedAt);
  const durationMs =
    run.completedAt === null ? null : new Date(run.completedAt).getTime() - started.getTime();

  const fallbackSources = run.sources.filter((s) => !s.coverage.isPrimary && s.recordsLoaded > 0);

  return (
    <div className="run">
      <div className="run__head">
        <div>
          <span className={`pill pill--${run.status}`}>{run.status}</span>
          <span className="run__id">{run.runId}</span>
        </div>
        <span className="muted">
          {started.toLocaleString('en-GB', { timeZone: 'UTC' })} UTC
          {durationMs !== null && ` · ${(durationMs / 1000).toFixed(1)}s`}
          {` · ${run.mode}`}
        </span>
      </div>

      <div className="run__coverage">
        Primary county <strong>{run.primaryCounty}</strong>
        {fallbackSources.length === 0
          ? ' — every loaded dataset covers the primary county; no fallback was used.'
          : ` — ${fallbackSources.length} dataset(s) fell back to a neighbouring county.`}
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>Source</th>
            <th className="num">Fetched</th>
            <th className="num">Loaded</th>
            <th className="num">New</th>
            <th className="num">Time</th>
            <th>County</th>
          </tr>
        </thead>
        <tbody>
          {run.sources.map((source) => (
            <tr
              key={source.sourceSystem}
              className={source.recordsLoaded === 0 ? 'row--muted' : ''}
            >
              <td>
                <div>{source.sourceLabel}</div>
                {source.limitations.map((limitation, index) => (
                  <div key={index} className="limitation">
                    <span className={`tag tag--${limitation.kind}`}>
                      {limitation.kind.replace('_', ' ')}
                    </span>
                    {limitation.detail}
                    {limitation.evidence !== null && (
                      <span className="limitation__evidence"> Evidence: {limitation.evidence}</span>
                    )}
                  </div>
                ))}
              </td>
              <td className="num">{number(source.recordsFetched)}</td>
              <td className="num">{number(source.recordsLoaded)}</td>
              <td className="num">{number(source.inserted)}</td>
              <td className="num">{(source.fetchDurationMs / 1000).toFixed(1)}s</td>
              <td>
                {source.coverage.countyName}
                {!source.coverage.isPrimary && <span className="tag tag--fallback">fallback</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {run.validation !== null && (
        <div className={`gate ${run.validation.passed ? 'gate--pass' : 'gate--fail'}`}>
          <strong>Publication gate {run.validation.passed ? 'passed' : 'failed'}</strong>
          <span>
            {number(run.validation.parquetRowCount)} rows ·{' '}
            {number(run.validation.distinctParcelCount)} distinct parcels ·{' '}
            {run.validation.duplicateParcelCount} duplicates · {run.validation.nullParcelCount} null
            keys
            {run.validation.failureReason !== null && ` — ${run.validation.failureReason}`}
          </span>
        </div>
      )}

      {run.notes.length > 0 && (
        <ul className="notes">
          {run.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Overview() {
  const ledger = useAsync(() => loadRunLedger(), []);
  const summary = useAsync(() => getDatasetSummary(), []);

  return (
    <div className="stack">
      <section className="card">
        <h2>Dataset</h2>
        <AsyncBoundary state={summary} label="dataset totals">
          {(data) => (
            <>
              <div className="stats">
                <Stat value={number(data.properties)} label="Properties" />
                <Stat
                  value={number(data.geocoded)}
                  label="Geocoded"
                  note={`${((data.geocoded / data.properties) * 100).toFixed(1)}% mappable`}
                />
                <Stat value={number(data.permits)} label="Permits" />
                <Stat value={number(data.openPermits)} label="Still open" />
                <Stat value={number(data.withPermits)} label="Parcels with permits" />
                <Stat
                  value={number(data.outOfAreaOwners)}
                  label="Out-of-area owners"
                  note="mailing ZIP outside county"
                />
              </div>
              <p className="card__lede">
                Of {number(data.permits)} permits, <strong>{number(data.sourcedPermits)}</strong>{' '}
                come from county records and <strong>{number(data.generatedPermits)}</strong> are
                generated because no lawful public feed exists for roofing permits in Pennsylvania.
                Generated records are marked everywhere they appear.
              </p>
            </>
          )}
        </AsyncBoundary>
      </section>

      <section className="card">
        <h2>Pipeline runs</h2>
        <p className="card__lede">
          Ingestion is continuous rather than a one-off load. Every run records what it read, how
          much moved, what changed, and what each source could not supply.
        </p>
        <AsyncBoundary
          state={ledger}
          label="run history"
          empty={(data) => data.runs.length === 0}
          emptyMessage="No ingestion run has been recorded yet."
        >
          {(data) => (
            <>
              <p className="muted">
                {data.runs.length} run{data.runs.length === 1 ? '' : 's'} recorded · latest{' '}
                {new Date(data.updatedAt).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC
              </p>
              {data.runs.map((run) => (
                <RunDetail key={run.runId} run={run} />
              ))}
            </>
          )}
        </AsyncBoundary>
      </section>
    </div>
  );
}
