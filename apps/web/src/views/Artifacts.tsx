import type { PublishedArtifact } from '@oracle/schema';

import { AsyncBoundary } from '../components/Async';
import { loadRunLedger } from '../data/ledger';
import { useAsync } from '../hooks/useAsync';

/**
 * The IPFS artifacts this dataset publishes.
 *
 * Publishing to IPFS is what makes the dataset independent of whoever happens to be hosting it:
 * the content identifier is derived from the bytes, so anyone can verify they received exactly
 * what was published, and the data outlives this deployment.
 *
 * The interactive query layer deliberately reads the same bytes from the CDN rather than the
 * gateway — see the note rendered below. Both are the same content, and the CID is what proves it.
 */

const LABELS: Record<PublishedArtifact['artifact'], string> = {
  'query-table': 'Property query table',
  'permit-table': 'Permit query table',
  'business-table': 'Registered business table',
  'dataset-coverage': 'Dataset coverage manifest',
};

function isIpns(artifact: PublishedArtifact): boolean {
  return !artifact.ipnsName.startsWith('ipfs:');
}

function ArtifactCard({ artifact }: { artifact: PublishedArtifact }) {
  const megabytes = (artifact.bytes / 1024 / 1024).toFixed(2);

  return (
    <div className="unavailable__item">
      <div className="unavailable__head">
        <strong>{LABELS[artifact.artifact] ?? artifact.artifact}</strong>
        <span
          className={isIpns(artifact) ? 'tag tag--sourced' : 'tag tag--derived'}
          title={
            isIpns(artifact)
              ? 'Has a stable IPNS address that follows every republish.'
              : 'Pinned and addressed by content identifier only; a republish produces a new CID.'
          }
        >
          {isIpns(artifact) ? 'IPNS + CID' : 'CID only'}
        </span>
      </div>

      <dl className="kv">
        <dt>CID</dt>
        <dd className="mono">{artifact.cid}</dd>
        {isIpns(artifact) && (
          <>
            <dt>IPNS</dt>
            <dd className="mono">{artifact.ipnsName}</dd>
          </>
        )}
        <dt>Size</dt>
        <dd>{megabytes} MB</dd>
        <dt>Published</dt>
        <dd>{new Date(artifact.publishedAt).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC</dd>
      </dl>

      <a className="chip" href={artifact.gatewayUrl} target="_blank" rel="noreferrer">
        Open on the IPFS gateway
      </a>
    </div>
  );
}

export function Artifacts() {
  const ledger = useAsync(() => loadRunLedger(), []);

  return (
    <div className="stack">
      <section className="card">
        <h2>IPFS artifacts</h2>
        <p className="card__lede">
          Each published table is pinned to IPFS and addressed by a content identifier derived from
          its bytes, so anyone can verify they received exactly what was published. The property
          table also carries an IPNS name — a stable address that always resolves to the current
          version, so consumers do not have to track a new CID on every republish.
        </p>

        <AsyncBoundary
          state={ledger}
          label="published artifacts"
          empty={(data) => data.runs.every((run) => run.published.length === 0)}
          emptyMessage="No artifacts have been published yet."
        >
          {(data) => {
            const artifacts = data.runs.find((run) => run.published.length > 0)?.published ?? [];

            return (
              <div className="unavailable">
                {artifacts.map((artifact) => (
                  <ArtifactCard key={artifact.cid} artifact={artifact} />
                ))}
              </div>
            );
          }}
        </AsyncBoundary>
      </section>

      <section className="card">
        <h2>Why the query layer reads from the CDN</h2>
        <p className="card__lede">
          The interactive views query the same bytes over the CDN rather than the IPFS gateway, and
          that is a deliberate split rather than a shortcut.
        </p>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Query</th>
                <th className="num">CDN</th>
                <th className="num">IPFS gateway</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Row count (reads Parquet footer only)</td>
                <td className="num">~70 ms</td>
                <td className="num">1.6 s</td>
              </tr>
              <tr>
                <td>Filtered scan across two columns</td>
                <td className="num">~70 ms</td>
                <td className="num">62.8 s</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="card__lede">
          A columnar scan issues many byte-range requests, and gateway round-trip latency dominates
          the total. IPFS is therefore the canonical, verifiable, host-independent copy; the CDN is
          a cache of the identical content for interactive use. The CID above is what proves the two
          are the same data — fetch it from any gateway and hash it.
        </p>
      </section>
    </div>
  );
}
