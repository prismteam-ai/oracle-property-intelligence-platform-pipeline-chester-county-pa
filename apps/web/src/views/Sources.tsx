import { AsyncBoundary } from '../components/Async';
import { ProvenanceTag } from '../components/Provenance';
import { getSourceBreakdown } from '../data/queries';
import { useAsync } from '../hooks/useAsync';

/**
 * Where every record came from, and what could not be obtained.
 *
 * The absences matter as much as the counts. Four signals this product surfaces have no lawful
 * automated feed in Pennsylvania, and stating that plainly — with the evidence — is more useful
 * than a page that silently shows only what happened to work.
 */

interface Unavailable {
  label: string;
  reason: string;
  evidence: string;
}

const UNAVAILABLE: Unavailable[] = [
  {
    label: 'Municipal roofing permits',
    reason:
      'Pennsylvania issues building permits at municipal level, not county level. Chester County ' +
      'issues none at all, and its 73 municipalities each run their own system. West Chester ' +
      'Borough disallows automated access to its permit records.',
    evidence: 'robots.txt: Disallow: /PermittingPublic/, /Parcels/, /ApplicationPublic/',
  },
  {
    label: 'Contractor registry (PA Attorney General, HICPA)',
    reason:
      'The state registry sits behind a WAF that rejects every non-browser client. There is no ' +
      'API and no bulk export. A Right-to-Know request is the only compliant route.',
    evidence: 'HTTP 403 on every endpoint; redirect to /blocked/',
  },
  {
    label: 'BBB contractor ratings',
    reason:
      'No self-serve API exists and the terms of use prohibit automated collection. Ingesting ' +
      'BBB data is not lawfully possible without a partner agreement.',
    evidence: 'api.bbb.org returns HTTP 401 (partner-gated)',
  },
  {
    label: 'Year built / roof age',
    reason:
      'No year-built column is published anywhere in Chester County. Confirmed absent from the ' +
      'assessment system’s own layer, not merely omitted from the public copy.',
    evidence: 'iasWorld CAMA-backed layer field list',
  },
];

export function Sources() {
  const breakdown = useAsync(() => getSourceBreakdown(), []);

  return (
    <div className="stack">
      <section className="card">
        <h2>Records by source</h2>
        <AsyncBoundary state={breakdown} label="source breakdown" empty={(d) => d.length === 0}>
          {(data) => (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Source system</th>
                    <th>Provenance</th>
                    <th className="num">Records</th>
                    <th>Collected</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((row) => (
                    <tr key={`${row.source_system}-${row.provenance_tier}`}>
                      <td className="mono">{row.source_system}</td>
                      <td>
                        <ProvenanceTag tier={row.provenance_tier} />
                      </td>
                      <td className="num">{row.records.toLocaleString('en-US')}</td>
                      <td className="muted">
                        {row.latest === null
                          ? 'n/a'
                          : new Date(row.latest).toISOString().slice(0, 16).replace('T', ' ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AsyncBoundary>
      </section>

      <section className="card">
        <h2>What could not be obtained</h2>
        <p className="card__lede">
          These four signals have no lawful automated feed. Rather than omitting them, the pipeline
          generates them and marks every value as generated wherever it appears.
        </p>
        <div className="unavailable">
          {UNAVAILABLE.map((item) => (
            <div key={item.label} className="unavailable__item">
              <div className="unavailable__head">
                <strong>{item.label}</strong>
                <span className="tag tag--access_denied">unavailable</span>
              </div>
              <p>{item.reason}</p>
              <p className="limitation__evidence">Evidence: {item.evidence}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
