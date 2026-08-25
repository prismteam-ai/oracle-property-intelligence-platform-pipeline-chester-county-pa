# Oracle Property Intelligence Platform Pipeline - Chester County, PA

## Context

This repository is the **data gathering and ingestion pipeline** that supplies the [Roofing CRM & Lead Identification UI](https://github.com/prismteam-ai/roofing-crm). The CRM helps roofing companies explore properties in their service area, identify aging roofs and open roofing permits, and turn those signals into leads. This pipeline story covers collecting, loading, reconciling, and exposing the underlying property and permit datasets; the CRM UI/workflow itself is out of scope here.

The Oracle ingestion pipeline has been started, but the full **Chester County, PA** dataset has not been completely uploaded, reconciled, or demonstrated. The infrastructure must be designed so Oracle does not carry ongoing infrastructure cost by default. For this candidate exercise, the candidate acts as both Oracle and builder: they are responsible for completing the pipeline and proving the low-cost infrastructure approach.

The pipeline must be continuous and incremental (ongoing ingestion of new and changed records over time) and must publish eligible data artifacts to Elephant IPFS (the Elephant protocol’s decentralized storage layer, following Lexicon / elephant-cli / Filebase+IPNS conventions used by the Elephant oracle skills).

**Primary geography:** Chester County, Pennsylvania.  
**Fallback geography:** If required data is unavailable for Chester County, attempt neighboring Pennsylvania counties—**Montgomery**, **Delaware**, and **Bucks**—and document which county each dataset covers.

In addition to standard property intelligence, the pipeline must surface signals relevant to **roofing lead generation**, including roof age, open roofing permits (especially long-open permits), contractor identity, BBB rating scores where available, ownership/contact fields where available, and accurate property coordinates for radius-based search.

## Description

Complete the Oracle pipeline by loading all available Chester County, PA (or documented neighboring-county fallback) property, permit, ownership, business, contractor, location, and public-source data into an MCP-ready database. Use IPFS and DuckDB to minimize Oracle-hosted infrastructure costs while enabling UI and agent access to answer property intelligence questions that support the roofing CRM—especially aged-roof and open-permit lead discovery within a map radius.

The pipeline must demonstrate that data is ingested on an ongoing basis (not a one-shot bulk load): support incremental / windowed refreshes, preserve run history with record deltas and timestamps, and re-publish updated artifacts to Elephant IPFS.

## Acceptance Criteria

### Geography & coverage
- Target **Chester County, PA** as the default and primary county for ingestion and demos.
- If data is unavailable for Chester County for a given source, try neighboring Pennsylvania counties (**Montgomery**, **Delaware**, **Bucks**).
- Document which county each uploaded dataset covers when falling back.
- Confirm the pipeline run summary clearly states primary vs. fallback county coverage.

### Data loading
- Run the Oracle pipeline until all available county data is uploaded.
- Load available property records into the database.
- Load available permit records into the database, with emphasis on **roofing-related permits**.
- Preserve permit status, open/close dates (or equivalent), and duration-open signals so long-open permits can be identified.
- Load available ownership records into the database.
- Load available contractor records into the database.
- Load available BBB / contractor rating scores where publicly available.
- Load available business records into the database.
- Load available location and coordinate data into the database (required for GPS/pin-drop radius queries in the CRM).
- Capture roof age or best-available proxies (e.g., year built, last roofing permit/completion date) so properties with roofs older than a configurable threshold (default suggestion: **15 years**) can be queried.
- Reconcile duplicate entities across all uploaded datasets.
- Preserve source provenance for uploaded records.
- Design and implement the pipeline as continuous / incremental:
  - Support ongoing ingestion of new and changed records (scheduled or on-demand refreshes, change detection or bounded windows, idempotent steps).
  - Maintain a visible history of pipeline runs (timestamps, source list, record counts, deltas, any source limitations).
  - Demonstrate that data continues to be ingested and published over time (multiple runs or simulated ongoing updates).

### Infrastructure & access
- Optimize pipeline performance where feasible.
- Identify slow source sites or constrained data sources.
- Document pipeline speed limitations and source constraints.
- Design the infrastructure so Oracle does not carry ongoing infrastructure cost by default.
- Use IPFS for decentralized storage of eligible dataset artifacts.
- Use DuckDB for local or portable analytical querying.
- Structure the database to support MCP access.
- Enable agent access to query the database.
- Provide a UI for exploring the uploaded data.

### Roofing CRM–supporting queries
- Support radius-based property identification using coordinates (around a GPS point or map pin).
- Support questions about properties with roofs older than 15 years (or a configurable age threshold).
- Support questions about properties with **open roofing permits**, including those that have remained open for many years.
- Support returning permit details with contractor name and BBB rating score where available.
- Support questions about properties that have not exchanged ownership in more than 10 years.
- Support questions about properties with regional (or out-of-area) owners.
- Return source-backed answers where source data is available.

### Demonstration
- Demonstrate the uploaded dataset through the UI.
- Demonstrate the uploaded dataset through an agent query aligned to roofing lead discovery.
- Demonstrate that Oracle can operate without carrying the infrastructure cost.
- Confirm the candidate fulfilled both Oracle and builder responsibilities for this milestone.
- Pass the demo using real uploaded Chester County records (or documented neighboring-county fallback records).

## Demo Transcript
- Presenter: “I will demonstrate that the Oracle pipeline has loaded the available dataset for Chester County, Pennsylvania—or a documented neighboring-county fallback—that the data is queryable through DuckDB, that eligible artifacts are stored through IPFS, and that both the UI and agent can answer property intelligence questions that support roofing lead generation.”
- Presenter: “First, I am opening the pipeline run summary.”
  - Expected Result: The system displays the completed pipeline run, source list, county coverage (Chester vs. Montgomery/Delaware/Bucks fallback), record counts, timestamps, and any documented source limitations.
- Presenter: “Show the total uploaded records by source.”
  - Expected Result: The system shows uploaded property, permit, ownership, contractor (with BBB rating where available), business, and coordinate records with collection timestamps and provenance.
- Presenter: “Now I am opening the DuckDB-backed query layer.”
  - Expected Result: The system confirms that the loaded data is available for structured querying without requiring Oracle-hosted database infrastructure.
- Presenter: “Show the IPFS artifacts created for the uploaded datasets.”
  - Expected Result: The system displays IPFS references or content identifiers for eligible dataset artifacts.
- Presenter: “Using the UI, show properties within a sample radius that have roofs older than 15 years.”
  - Expected Result: Matching properties are returned with roof-age basis, coordinates, and source provenance.
- Presenter: “Show properties in that area with open roofing permits, prioritizing permits that have remained open for many years, including contractor and BBB rating where available.”
  - Expected Result: Results include permit status/open duration, contractor identity, BBB score when present, and clear source backing.
- Presenter: “Now I am asking the same type of questions through the agent.”
  - Agent Prompt: “Which properties in Chester County within five miles of West Chester have roofs older than 15 years?”
    - Expected Result: The agent returns matching properties, explains the reasoning, and includes source-backed evidence.
  - Agent Prompt: “Which properties near that area have open roofing permits that have been open for many years, and who is the listed contractor?”
    - Expected Result: The agent returns a filtered list with permit age/open duration, contractor details, BBB rating when available, and clearly identifies any assumptions or missing data.
- Presenter: “Finally, I will show that the system is MCP-ready.”
  - Expected Result: The system demonstrates an MCP-ready interface or documented MCP-compatible query structure that agents and the roofing CRM can use without changing the data model.

## Out of Scope
- Roofing CRM UI, map pin/GPS interaction design, and lead outreach workflows (covered in [roofing-crm](https://github.com/prismteam-ai/roofing-crm)).
- Live outbound messaging to property owners.

## Reference
- [Roofing CRM & Lead Identification UI](https://github.com/prismteam-ai/roofing-crm)
- [Soofi XYZ Team Kit](https://github.com/soofi-xyz/soofi-xyz-team-kit)
- [Elephant Oracle Skills](https://github.com/elephant-xyz/skills)

---

# Implementation

## Live runtime

**https://d3dix6yacibswc.cloudfront.net** — public, no credentials, no setup.

| Tab | What it shows |
|---|---|
| **Overview** | Dataset totals and the full pipeline run history — sources, record counts, deltas, timings, per-source limitations, and the publication gate result. |
| **Explore** | Map with pin-drop or GPS, configurable radius and roof-age threshold. Returns aged roofs and open roofing permits with contractor and BBB rating. |
| **Ask** | Natural-language questions. The agent writes DuckDB SQL, your browser executes it, and the agent explains the rows — the query is shown so any answer can be checked rather than trusted. |
| **Query** | SQL console. DuckDB runs in the browser tab against the published Parquet — there is no query server. |
| **MCP tools** | The eight Elephant-compatible MCP tools plus `queryBusinesses`, runnable in the page. The same definitions the MCP server registers, imported rather than reimplemented. |
| **IPFS** | Content identifiers and IPNS names for every published artifact, and why the interactive views read the same bytes from the CDN. |
| **Sources** | Records by source and provenance, and what could not be obtained, with evidence. |

## What is in the dataset

One full ingestion takes about 80 seconds.

| | |
|---|---|
| Properties | **193,232** (194,718 fetched, 1,486 duplicate parcel rows reconciled) |
| Permits | **72,606** — 49,158 from county records, 23,448 generated |
| Registered businesses | **102,336** (172,195 upstream rows, one per business-officer pair) |
| Total records | **368,174** |
| Geocoded | 193,015 (99.9%) |
| County-published year built | 7,102 parcels (2018–2022 new construction) |
| Roof ages: sourced / generated | 7,102 / 168,594 |
| Permits still open | 15,619 |
| Owners with an out-of-area mailing address | 11,026 |
| Parcels with a registered business | 8,923 (25,168 businesses placed on exactly one parcel) |

The publication gate requires the exported row count to equal the number of distinct parcels with
no duplicate or null keys, and the same of permits against distinct permit ids. A run that fails
it exports nothing.

The permit count fell from 73,856 because the county's EnerGov layers republish a permit as
several features — 1,249 excess rows across 1,100 permit ids, one of them 31 copies of a single
permit — and nothing collapsed them until now. Every earlier permit figure was overstated by
that much, and a parcel reached the CRM carrying the same open permit repeatedly.

## Provenance

Four requested signals — roof age, roofing permits, contractor identity and BBB rating — have no
lawful county-wide feed in Chester County. Pennsylvania issues building permits municipally rather
than at county level, Chester County issues none at all, the state contractor registry blocks
non-browser clients, and BBB's terms prohibit automated collection. Evidence for each is in
[docs/source-constraints.md](docs/source-constraints.md).

The rule is that wherever a real source exists, it wins. Roof age has one for part of the county:
the Planning Commission publishes a year built for 7,102 parcels built 2018–2022, so those carry a
real `built_year` and a roof age derived from it (`roof_age_basis = 'construction_year_proxy'`).

Everything else is generated, marked `provenance_tier = 'synthetic'` in the data and badged in the
interface. `built_year` is never generated — a parcel carries the county's year or none at all —
because a fabricated value in a column consumers read as assessor-sourced is not fixed by a badge
in a UI that most consumers never see. Filter `roof_age_basis <> 'synthetic'` for strictly
source-backed roof ages. The full model is in [docs/provenance.md](docs/provenance.md).

## Running it

Requires Node 24+, pnpm and [`just`](https://github.com/casey/just). AWS credentials are needed
only to deploy.

```bash
just setup                  # install workspace dependencies
just ingest                 # full county ingestion (~80s) -> DuckDB + Parquet
just stage-data             # copy artifacts into the web bundle
just build                  # build every package
just deploy                 # cdk deploy to us-east-2
```

`just ingest -- --limit 300` runs a fast smoke ingestion instead of the full county, and
`just refresh` chains ingest, stage and deploy in one step.

Ingestion also runs unattended: an EventBridge rule invokes the pipeline in a Lambda nightly at
03:20 UTC, writing the refreshed tables and ledger straight to the bucket CloudFront serves, so a
scheduled run appears on the Overview tab without a deploy. Those runs are tagged `scheduled` in
the run history; hand-run ones are tagged `manual`. Publishing to IPFS is deliberately not on the
schedule — see [docs/architecture.md](docs/architecture.md#the-schedule).

```bash
just check                  # format, types, tests, build - the same gate CI runs
```

### The MCP server

```bash
just mcp                    # stdio MCP server, 8 Elephant-compatible tools
```

No environment and no ingestion are required — it reads the published dataset over HTTP. Point
`ORACLE_DATASET_BASE` at a local `data/query-tables/chester` directory or an IPFS gateway path to
read from somewhere else. To use it from an MCP client:

```json
{
  "mcpServers": {
    "oracle-chester": { "command": "npx", "args": ["tsx", "packages/mcp/src/server.ts"] }
  }
}
```

### Publishing to IPFS

```bash
just publish                # dry run — shows what would upload, uploads nothing
just publish-live           # real publish; needs FILEBASE_* in .secrets.env
```

Publishing is a separate, explicit step rather than part of `just ingest`. Content-addressed data
cannot be withdrawn once it propagates, so the pipeline prepares and validates while a human
commits the publish.

## Architecture

No database, no VPC, no always-on compute. The pipeline writes a single Parquet file per table;
the browser reads it directly over HTTP byte ranges with DuckDB-WASM, so the analytical engine is
the visitor's own tab and answering a query costs nothing. Measured on the deployed site: 200 rows
in ~70 ms over a 15 MB Parquet, and ~130 ms on the first query of a session while the Parquet
footer and the first row group are fetched.

Standing cost is about **$0.01/month** — S3 storage only. The Lambda and CloudFront free tiers are
perpetual, and there is no NAT gateway, managed database or search cluster.

**Browser requirements:** WebAssembly and Web Workers. No DuckDB extension is loaded and no browser
extension is needed. Both the `eh` and `mvp` WASM bundles ship with runtime feature detection —
Chrome/Edge 90+, Firefox 89+ and Safari 15+ use `eh`. The multithreaded `coi` bundle is
deliberately not used, so no COOP/COEP headers are required.

Details, deployment findings and the deviations from the standard stack are in
[docs/architecture.md](docs/architecture.md).

## Schema

The published property table carries the 37 columns of the Elephant county query table, in
published order and with published types, read from the live Lee, Palm Beach, Miami-Dade, Orange
and Santa Clara datasets. Twelve columns are added as a strict superset — owner mailing address,
provenance, roof-age basis, run id — so `SELECT <the 37>` behaves identically here as on any other
county. The permit table follows the same rule against its 20 columns.

## Layout

```
.github/workflows    CI - format, types, tests and build on every push and pull request
apps/web             Vite + React SPA — DuckDB-WASM query layer, MapLibre map, provenance badges
apps/api             CDK infrastructure (us-east-2, CDK-only)
apps/api/src/agent   Agent Lambda — plans a query, then explains the rows the browser ran
packages/pipeline    ArcGIS + EnerGov ingestion, transform, DuckDB staging, Parquet export
packages/mcp         MCP server: the eight Elephant-compatible tools, plus queryBusinesses
packages/schema      Zod schemas for the query tables, provenance and run ledger
packages/synthetic   Deterministic generator for the unobtainable signals — isolated on purpose
packages/shared      EPSG:2272 reprojection, haversine, bounding boxes
```

## Documentation

- [docs/source-constraints.md](docs/source-constraints.md) — every source, what it supplies, and the evidence where it supplies nothing
- [docs/provenance.md](docs/provenance.md) — the sourced / derived / generated model
- [docs/architecture.md](docs/architecture.md) — design, cost, deployment findings, deviations
