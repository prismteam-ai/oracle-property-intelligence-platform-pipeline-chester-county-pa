/** Injected by Vite at build time; see `define` in vite.config.ts. */
declare const __BUILD_TIME__: string;

/**
 * Phase 0 application shell.
 *
 * This exists so the deployed runtime is real and reachable before any feature work lands.
 * Each panel below is replaced by its live implementation as the pipeline phases complete.
 */
export function App() {
  return (
    <div className="app">
      <header className="masthead">
        <div className="masthead__title">
          <span className="masthead__mark">◆</span>
          <div>
            <h1>Oracle — Chester County</h1>
            <p>Property, permit and ownership intelligence for Chester County, Pennsylvania</p>
          </div>
        </div>
        <span className="pill pill--live">Runtime live</span>
      </header>

      <main className="grid">
        <section className="card">
          <h2>Pipeline run</h2>
          <p className="card__lede">
            Source list, county coverage, record counts, deltas and documented source limitations
            for each ingestion run.
          </p>
          <p className="status status--pending">No ingestion run recorded yet</p>
        </section>

        <section className="card">
          <h2>Records by source</h2>
          <p className="card__lede">
            Property, permit, ownership, contractor, business and coordinate records with collection
            timestamps and provenance.
          </p>
          <p className="status status--pending">Awaiting first run</p>
        </section>

        <section className="card">
          <h2>Query layer</h2>
          <p className="card__lede">
            DuckDB running in your browser, reading the published Parquet dataset directly over HTTP
            range requests. No database server is involved.
          </p>
          <p className="status status--pending">Dataset not yet published</p>
        </section>

        <section className="card">
          <h2>IPFS artifacts</h2>
          <p className="card__lede">
            Content identifiers for the published query table and dataset coverage manifest,
            resolvable through the public gateway.
          </p>
          <p className="status status--pending">Not yet published</p>
        </section>
      </main>

      <footer className="footer">
        <span>Deployed to AWS CloudFront · us-east-2</span>
        <span className="footer__stamp">Build {__BUILD_TIME__}</span>
      </footer>
    </div>
  );
}
