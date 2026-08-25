# Architecture — Oracle Property Intelligence Pipeline (Chester County, PA)

Implementation of this foundation lives in this repo as `packages/config`, `packages/explorer`, and `infra/` (see [PIPELINE_LAYOUT.md](PIPELINE_LAYOUT.md)). Ingest still runs in `elephant-pipeline`, not here.

**Current deploy:** see [CURRENT_DEPLOY.md](CURRENT_DEPLOY.md) for the hosted URL, published coverage, and demo rules.

This document is the foundation stack [Slowking](https://github.com/soofi-xyz/soofi-xyz-team-kit) would recommend and score highly: drive existing Oracle skills, publish to IPFS, serve idle queries with DuckDB, and ship a **hosted** pipeline explorer. It is not a scored evaluation of a submission.

## Purpose

This system is the **Oracle property-intelligence pipeline** for **Chester County, Pennsylvania** (FIPS `42029`): it discovers county sources, drives existing `elephant-xyz/skills` against `oracle-node` to ingest, reconcile, and publish appraisal, permit, ownership, contractor, BBB, business, and coordinate records, then exposes those records on a **DuckDB + Filebase/IPFS/IPNS** query plane so a roofing operator (and the Roofing CRM / downstream agents) can find properties with **aging roofs** and **long-open roofing permits** inside a **map radius**, with contractor/BBB and provenance attached.

It serves Oracle/builder operators and read-only consumers (Donphan via `@elephant-xyz/mcp`, a hosted pipeline/ops explorer, and later the Roofing CRM). It is **not** a roofing CRM, map-pin product, outreach tool, RAG stack, or a parallel Python scraper. Neon exists only as an **ephemeral ingest/reconcile** store during runs; idle query traffic must not keep paid Oracle-hosted compute running by default.

## Design principles

- **Intent-first.** The outcome is Chester (or documented PA fallback) roofing-lead intelligence at realistic county scale — not a checklist of tools.
- **Drive skills; never reimplement scrapers.** Oracle sequences `onboard-county` and stage skills on `oracle-node`. New builder surface is TypeScript orchestration, explorer, and publish wiring — not a second ingest engine.
- **Idle-cheap.** Ingest may use AWS + Neon while a run is active. After publish, the query plane is public Parquet/JSON on IPFS/IPNS plus scale-to-zero static hosting. No always-on RDS, Neon, Athena, Amplify SSR, or Lambda APIs as the demo query path.
- **MCP, not Neon, for agents.** Donphan answers via `@elephant-xyz/mcp` (`getOracleDatasetInfo`, `queryProperties` over IPFS Parquet, `findPropertiesInArea`, `queryPermits`, `getOracleProperty`). Direct Neon SQL or raw IPFS/S3 from the exploration agent is an access-boundary failure.
- **Hosted runtime only.** The evaluation runtime is a public URL the evaluator can exercise without `npm run dev`, Docker Compose, or local DuckDB CLI. Local-only demos score 0.
- **Honest geography.** Primary county is Chester, PA. If a source is missing, try Montgomery, Delaware, then Bucks; document per-source county, FIPS, and limitations in coverage + run history. Never claim Chester coverage for fallback rows.
- **Provenance everywhere.** Every property, permit, contractor, and BBB fact carries source system, timestamps, and IPFS CID / coverage pointer.
- **Incremental, not one-shot.** Two or more ingest windows, visible run history with counts and deltas, idempotent loads, re-publish of the same IPNS names to new CIDs.
- **No RAG.** Do not add Espeon, embeddings indexes, or chat-over-chunks. Roofing questions are structured DuckDB/MCP queries over published tables plus consolidated property JSON.
- **No Watchog / Klefki / Hoothoot as primary.** Those products are adjacent consumers or unrelated portals; they are not this assignment’s spine.

## System context

```mermaid
flowchart LR
  subgraph sources [Public sources]
    APPR[Chester PA appraiser / GIS]
    PERM[Permit portal Accela or vendor]
    BBB[BBB contractor categories]
    OVT[Overture places catalog]
  end

  subgraph oracle [oracle-node + elephant-xyz/skills]
    DISC[county-discovery]
    ONB[onboard-county stages]
    DISC --> ONB
  end

  subgraph ephemeral [Ingest-time only]
    NEON[Neon elephant-query-db]
    S3[AWS S3 artifacts us-east-2]
  end

  subgraph published [Idle query plane]
    FB[Filebase IPFS]
    IPNS[IPNS names]
    PQ[Query-table Parquet]
    CV[dataset-coverage.json]
    RH[run-history.json]
    GEO[Geo index]
  end

  subgraph consumers [Read consumers]
    MCP["@elephant-xyz/mcp"]
    WASM[Hosted explorer DuckDB-wasm]
    DON[Donphan agent]
    CRM[Roofing CRM future]
  end

  APPR --> ONB
  PERM --> ONB
  BBB --> ONB
  OVT --> MCP
  ONB --> S3
  ONB --> NEON
  NEON --> PQ
  NEON --> CV
  S3 --> FB
  PQ --> FB
  CV --> FB
  RH --> FB
  GEO --> FB
  FB --> IPNS
  IPNS --> MCP
  IPNS --> WASM
  MCP --> DON
  WASM --> OPS[Ops explorer UI]
  CRM -.->|out of scope| MCP
```

Roofing CRM UI, pin-drop design, and outreach sit in an **out-of-scope** box: they consume the same MCP / Parquet contracts; this repo does not build them.

## Tech stack (the recommendation)

| Layer | Choice | Why Slowking / kit scores it | Alternatives that would score poorly |
|---|---|---|---|
| Language (new builder surface) | **TypeScript** (Node 22+). Vitest, ESLint, Prettier, `tsc`. | Golden Path `stack-typescript-for-apis`. Explorer, CDK, MCP config, publish helpers stay in one language. | Parallel Python ingest/CLI; notebooks as the product; mixed undocumented runtimes. |
| Ingest engine | **`elephant-xyz/skills` on `oracle-node`**, driven by **`oracle` + `use-oracle`**. Sibling layout: `oracle-node`, `elephant-query-db`, `Counties-trasform-scripts`, optional `lexicon`. | Kit spine. Skills already implement scrape → transform → permit adapter → BBB → Neon load → IPFS publish. | Reimplemented scrapers, custom Playwright harvesters, or a new Glue/Spark job that is not an existing Elephant stage. |
| AWS | **`us-east-2`**, **CDK** (`cdk deploy`) only for explorer hosting and any Oracle stack the skills already expect. Tag `project_name`. | `cloud-aws-primary`. Skills never hardcode accounts; use `AWS_PROFILE` / `AWS_REGION`. | Terraform/Pulumi/SAM; `us-east-1` by habit; always-on compute “for the demo.” |
| Filebase / IPFS / IPNS | Publish query-table Parquet, permit Parquet, coverage JSON, run-history JSON, geo index. IPNS names below. | Assignment + Oracle coverage contract. Idle storage is content-addressed, not a billed query cluster. | Pointing consumers at S3 URLs; unpublished local Parquet; pinning only on a laptop IPFS daemon. |
| DuckDB | **DuckDB-wasm in the hosted explorer** over HTTPS IPNS/IPFS Parquet. **DuckDB inside `@elephant-xyz/mcp`** for `queryProperties` / `queryPermits` (same files). | Assignment requires DuckDB; wasm keeps Oracle compute at zero idle; MCP is the agent contract. | Evaluator must run `duckdb` CLI locally; always-on DuckDB server; Athena/Redshift as the query path. |
| Neon | **`elephant-query-db` during ingest/reconcile only.** Pause/scale after publish. Never the demo query path. | Skills load and match here; cost constraint forbids idle Postgres as the product. | Always-on Neon/RDS as “the database”; Donphan or explorer querying Neon. |
| MCP | **`@elephant-xyz/mcp`** (`elephant` server). Wire Chester into maps below. | Donphan + CRM-ready without a custom agent protocol. | Homegrown MCP that talks to Neon; agents curling Filebase; skipping MCP entirely. |
| Hosted explorer | **Static TypeScript SPA on S3 + CloudFront** (CDK), DuckDB-wasm + public IPNS URLs. Pipeline/ops explorer, not roofing-CRM. | Deployed-only runtime gate; scale-to-zero; public published data. | Amplify SSR, always-on Lambda/API Gateway, RDS-backed UI, “run docker compose,” localhost. |
| Run-history store | **`run-history.json` (plus optional delta Parquet) on Filebase/IPFS**, IPNS `oracle-run-history-<county>`, linked from coverage JSON and the explorer. | Cheapest kit-conformant option: same publish path as coverage, public, no idle Dynamo/RDS. | DynamoDB, RDS, or a private GitHub gist the evaluator cannot open without side channels. |
| Scheduling | **Existing `county-ingest-run`** (on-demand + the skill’s seed feeder / backpressure). Document a second window (re-run or bounded refresh). | Incremental AC without a new workflow product. | New Machamp/Step Functions platform “because batch”; cron on the candidate’s laptop. |
| Auth | **Public explorer and public IPFS artifacts.** No Cognito, Klefki, or login wall. | Published county open data; credentials gate stays Pass with no secrets. Login walls fail evaluation if the evaluator cannot complete OAuth. | Cognito/Auth0 “for polish”; secrets in the SPA; PII behind a portal that is never granted. |
| Glue / PySpark | **Only if an existing Elephant stage already uses it.** Do not invent a Python lakehouse. | `stack-python-for-data` exception is Glue-only and pre-existing. | New PySpark ETL as the Chester pipeline. |
| LLM / RAG | **None for this product.** Optional Donphan uses MCP tools, not embeddings over the county. | Assignment outlaws RAG; Espeon would miss intent and inflate cost. | Vector DB, Bedrock Knowledge Bases, “chat with your parcels.” |

### Explicit contracts

- **TypeScript** for any new builder surface (explorer, CDK, config, tests).
- **No always-on RDS / Neon / Athena** as the demo query path.
- **DuckDB-wasm in the browser** over published Parquet (primary explorer). MCP DuckDB is the agent path over the same Parquet.
- **IPNS names (Filebase, county slug `chester`):**
  - `oracle-query-table-chester`
  - `oracle-dataset-coverage-chester`
  - `oracle-run-history-chester` (this assignment’s run ledger; linked from coverage)
  - Permit table follows the existing MCP pattern (HTTPS IPNS URL in `PERMIT_QUERY_TABLE_MAP`), named consistently with the query-table publish path.
  - Fallback counties use the same pattern: `oracle-query-table-<slug>`, `oracle-dataset-coverage-<slug>`.
- **MCP maps** (stdio / hosted MCP env; do not commit secrets):
  - `PROPERTY_QUERY_TABLE_MAP`: `"chester"` → `https://ipfs.filebase.io/ipns/<query-table-peer-id>`
  - `DATASET_COVERAGE_MAP` (or MCP built-in coverage defaults): `"chester"` → coverage IPNS
  - `PERMIT_QUERY_TABLE_MAP`: `"chester"` → permit Parquet IPNS URL
  - `ORACLE_OPEN_DATA_IPNS_MAP`: consolidated open-data IPNS for `getOracleProperty` / `getOracleDatasetInfo`
  - Geo: Chester centroids in the geo index referenced by `ORACLE_GEO_INDEX_IPNS` (or a documented Chester-specific geo IPNS if the shared index cannot be extended). `findPropertiesInArea` must work for West Chester sample radii.
- County slugs are kebab-case, matching Lee / palm-beach: **`chester`**, fallbacks **`montgomery`**, **`delaware`**, **`bucks`**. Coverage JSON always includes `stateCode: "PA"` and FIPS so slugs are not confused with other U.S. counties.

## Data model (canonical entities)

Canonical records follow Elephant lexicon / `elephant-query-db` / published query tables — **do not invent a parallel schema**. Chester-specific notes:

| Entity | Source of truth | Query-plane fields (illustrative) | Chester / PA notes |
|---|---|---|---|
| **Property** | Appraisal roll → Neon → `properties` Parquet | `property_id`, `parcel_identifier`, `county_name`, `state_code`, situs address, `latitude`/`longitude`, `built_year`, `roof_covering_material`, values, `owner_name` / `owners_text`, `last_sale_date`, `has_permits`, `permit_count`, `has_bbb_contractor`, `property_cid` | `state_code = 'PA'`. Chester upstream has **no usable year-built**; `built_year` stays **NULL**. Roof-age **proxy** is latest roofing permit `completion_date` / `permit_close_date` when present. Disclose `roof_age_basis`; never treat NULL `built_year` as a publish failure. |
| **Permit** | Permit adapter → Neon → `permits` Parquet | `property_improvement_id`, `property_id`, `parcel_identifier`, `permit_number`, `improvement_type`, `improvement_status`, date columns (`opened_date`, `permit_issue_date`, `permit_close_date`, `completion_date`, …), `source_system`, descriptions | Filter roofing via `improvement_type` / description (`Roof`, `Roofing`, shingle/membrane keywords). **Long-open**: status not closed/final **and** `opened_date`/`permit_issue_date` older than a configurable threshold (demo: many years). Preserve raw status; do not invent close dates. |
| **Ownership / tenure** | Appraisal ownerships | `owner_name`, `owners_text`, `owner_occupied`, `last_sale_date` | Tenure > 10 years: `last_sale_date` older than 10 years **or** null with documented assumption. Out-of-area owners: owner mailing city/state vs situs (from consolidated JSON / Neon match if not in the 37-column table — surface via `getOracleProperty` and explorer join, never guessed). |
| **Contractor** | Permit contacts + BBB harvest match | Name on permit JSON; `has_bbb_contractor`; BBB blocks on consolidated JSON | PA has **no Sunbiz**. Do not run `sunbiz-corporate-ingest`. Contractor identity comes from permit portals + BBB, not FL corporate bulk. |
| **BBB** | `bbb-harvest` | `bbbRating`, scores, categories on consolidated JSON / reputation tables | Harvest roofing-relevant contractor categories for the Chester market. Honest NULL when unmatched. |
| **Business** | Overture places (MCP `queryPlaces`) + any county business files the skills already load | Places parquet via catalog `placesTableUrl` | Not Sunbiz. `completionPercent` for places is often null — report that. |
| **Coordinates** | Appraisal / GIS | `latitude`, `longitude`; geo index centroids | Required for radius. If Chester GIS differs from appraiser, document and reconcile; do not drop pins without provenance. |
| **Roof-age proxies** | Last roofing permit completion only for Chester (`built_year` unavailable upstream) | Documented in coverage + explorer copy + `chester.json` | Default threshold **15 years**. Configurable in explorer SQL / MCP prompts. Honest NULL on `built_year`. |
| **Provenance** | `source_system`, load timestamps, `property_cid`, coverage JSON | Shown in explorer run summary and every result row | IPFS CID of consolidated JSON is the evidence handle. |
| **Run history** | `oracle-run-history-chester` JSON | `runId`, `startedAt`, `finishedAt`, sources, county vs fallback, counts, deltas, limitations | At least **two** runs. Deltas = new/changed/unchanged counts per source. |
| **Coverage JSON** | `.dataset-coverage/chester/dataset-coverage.json` → IPNS | Per `(county, source)`: `ingested_count`, `expected_count`, timestamps, `completionPercent` | Public IPFS only — never an S3 URL for Donphan/Miranda/explorer coverage. |

**PA vs Sunbiz:** Florida counties use `sunbiz-corporate-ingest` and `has_sunbiz_tenant`. Chester must leave Sunbiz stages **unrun**, set coverage `sunbiz` to skipped/not-applicable with reason `state != FL`, and keep `has_sunbiz_tenant` NULL. Business intelligence uses BBB + Overture places.

**Reconcile:** `query-db-loading-matching` matches permits to parcels by parcel id / address hash. Query-table publish **must pass the existing gate**: Parquet rows == distinct folio in Neon, zero duplicate/null folios.

## Pipeline stages

Drive these skills in order via `onboard-county` (or the named stage skill). **Do not** add `sunbiz-corporate-ingest`.

| Skill | Role in this assignment | Chester-specific notes |
|---|---|---|
| `county-discovery` | Research appraiser portal, permit vendor, parcel format, anti-bot, GIS | No AWS required. Record Chester PA portals; if a source 404s or geo-blocks, try Montgomery → Delaware → Bucks **for that source only**. US egress IP if portals geo-block. |
| `onboard-county` | Operator intake + sequence | Intake: AWS profile/region `us-east-2`, seed = Chester **pilot** GIS MUNI 1 + 16 (7,851 parcels), existing assets, **skip Sunbiz**, include BBB, target `elephant-query-db`. |
| `bootstrap-oracle-infra` | Verify/bootstrap stacks, buckets, secrets, Neon | Reuse existing Elephant Oracle stack when available; do not fork a second account architecture. Never log secrets. |
| `county-seed-data` | Parcel seed CSV | Chester parcel/APN format from discovery. Pilot then full county — toy handfuls fail functional scale. |
| `county-appraisal-onboarding` | Browser flow, prepare queue, transform wiring | PA transform handler via existing `transform-v2-builder` / `Counties-trasform-scripts` — not a one-off Python notebook. |
| `validate-county-transform` | Prove extract coverage across variability | Honest gaps (roof material, mailing address) go into coverage JSON, not silent NULLs presented as facts. |
| `county-permit-adapter` | Accela template or generic harvester | Roofing types and open/close dates are first-class. Identify slow/anti-bot permit sites in run history. |
| `county-ingest-run` | Deploy, seed feeder, end-to-end | **Run ≥ 2 times** (or one full + one incremental window) to prove continuous ingest. |
| `monitoring-county-ingestion` | Queues, S3 counts, Neon counts, ETAs | Explorer run summary should reflect these numbers, not a hardcoded markdown table. |
| `bbb-harvest` | Contractor reputation | Roofing-relevant BBB categories; match to permit contractors. |
| `query-db-loading-matching` | Load Neon, match parcel/address | Ingest-time only. |
| Query-table / coverage publish | `county-query-table-publish` (Oracle agent step) | Rebuild `properties` Parquet; publish permits Parquet; write coverage; update IPNS; **human** for PII upload if required (`--dry-run` then human publish). |
| MCP wiring | Maps listed above | `chester` must appear in `PROPERTY_QUERY_TABLE_MAP` and coverage map or Donphan will say the county is not served. |

**Fallback rule:** per source, if Chester is unavailable, ingest the neighbor, set `county` slug + `state_code` + FIPS correctly, and show **primary vs fallback** in the run summary. Do not merge fallback rows into `chester` IPNS silently.

## Query contracts

Roofing-lead questions must work in **both** the hosted explorer (DuckDB-wasm SQL over published Parquet) **and** Donphan (MCP). Default demo point: **West Chester, PA**, radius **5 miles**. Roof age threshold **15 years**. Tenure **10 years**.

**Current deploy:** Chester has appraisal + coordinates (154,497 folios, 58/73 munis), run history, and a published permit Parquet on IPNS/IPFS. Roof-age demos use **Montgomery** (`YEAR_BUILT`). Chester permit rows are not roofing UCC: 153 SmartGov UCC candidates and 2,477 county GIS health/planning records; 0 roofing-classified. Ownership, contractor, and BBB columns are empty on the published Chester query table — the explorer marks those filters unavailable rather than returning invented values.

| Question | Explorer (DuckDB-wasm) | Agent (MCP) |
|---|---|---|
| Properties in a radius | Join `properties` to geo (lat/lon Haversine or bbox) using `latitude`/`longitude`; or pre-filter IDs from a published geo artifact | `findPropertiesInArea` (bbox/polygon around West Chester) → `queryProperties` / `getOracleProperty` on IDs |
| Roofs older than 15 years | Chester: `built_year` is NULL — use **Montgomery** for `YEAR_BUILT`. When permit Parquet exists, Chester may use latest roofing `completion_date`; label `roof_age_basis` | Same county split: `county: "montgomery"` for year-built; explain Chester NULL year-built |
| Open roofing permits, long-open first | Permit Parquet is published (2,630 rows). Filter roofing-like types honestly: **0 classified matches**. Do not present county GIS health/planning as roofing UCC | `queryPermits` on `county: "chester"`; expected 2,630 rows / 153 UCC candidates / 0 roofing-classified |
| Permit + contractor + BBB | Join permit row to property; show BBB when `has_bbb_contractor` / reputation JSON present | `getOracleProperty` for BBB rating; never invent scores |
| Ownership > 10 years | `last_sale_date` cutoff; document NULL handling | `queryProperties` on `last_sale_date` |
| Out-of-area owners | Compare owner mailing vs situs from consolidated JSON (explorer may fetch CID via public gateway **only as display of published JSON**, not as the agent’s query path) | `getOracleProperty` ownership/address fields; MCP-only for Donphan |
| Coverage / freshness | Load `dataset-coverage.json` + `run-history.json` from IPNS | `getOracleDatasetInfo` (`county: "chester"`) |
| Businesses nearby | Optional `queryPlaces` in explorer if catalog has `placesTableUrl` | `getPlaceQuerySchema` → `queryPlaces` |

`queryProperties` constraints: single `SELECT`/`WITH…SELECT` on view `properties`, row cap 100–1000. `queryPermits` same pattern on view `permits`. Agents must not issue Neon SQL.

Suggested explorer views (wasm, not new warehouses): `v_roofing_leads` (radius + roof proxy), `v_open_roof_permits` (status + duration), `v_run_summary` (history JSON).

## Hosted runtime (evaluation gate)

**Must be deployed** (public HTTPS, no login):

1. **Pipeline/ops explorer** — S3 + CloudFront (or equivalent scale-to-zero static host). Three hash routes (legacy paths redirect):
   - **`#/ingest` (Data Source)** — KPI strip (folios, municipalities, ingest windows, idle compute); panels for Coverage (records by source + geography note), History (run deltas from IPNS `run-history.json`), Artifacts (IPNS names/links), Constraints (honest field limits)
   - **`#/query` (Query)** — DuckDB-wasm over published IPNS/IPFS Parquet; radius search; Chester **joins published permit Parquet** to parcels in radius (status, source class, open duration, roofing-classified count in banner); filters marked **unavailable** when unscorable (Chester roof age; tenure; owner location); open-permit filters **live** on Chester; visible loading copy during wasm + IPFS cold start (~20s first run)
   - **`#/mcp` (MCP)** — Copyable application maps JSON for `@elephant-xyz/mcp`; tool catalogue with README example questions; **Run** buttons exercise four tools in-browser (`listPublishedCounties`, `getOracleDatasetInfo`, `findPropertiesInArea`, `queryPermits`) plus `queryPlaces` unpublished refusal — browser demo, not the IDE MCP server. Chapter deep links: `#/mcp/properties`, `#/mcp/permits`, `#/mcp/coverage`, `#/mcp/places`
   County scope (Chester primary; Montgomery for roof age) is a header control, not a fourth tab.
2. **Published IPNS artifacts** reachable via `ipfs.filebase.io` (or the same gateway the MCP maps use).
3. **Demo video** linked from the PR, walking the transcript against **this** URL with real Chester (or documented fallback) rows.

**Evaluator must not be asked to:** clone and `npm install`, `docker compose up`, start DuckDB CLI, run ingest, or use `localhost`. Those fail the runtime gate (0/100).

**PR is the system of record:** hosted URL, IPNS names, MCP map snippets (no secrets), demo link, coverage honesty, and how to invoke Donphan (`county: "chester"`) all live on the PR.

### Demo transcript mapping

| Transcript beat | Explorer surface | Proof artifact |
|---|---|---|
| Open pipeline run summary | `#/ingest` → History panel | Two+ runs, deltas, Chester vs Montgomery/Delaware/Bucks |
| Totals by source | `#/ingest` → Coverage panel | Counts + timestamps + provenance; published permit records named separately from 0 roofing-classified matches |
| DuckDB query layer | `#/query` | WASM over IPNS Parquet; idle compute on Data Source |
| IPFS artifacts | `#/ingest` → Artifacts panel | IPNS names + `oracle-query-table-chester` etc. |
| Radius + roof > 15y | `#/query` (county **Montgomery**) | `YEAR_BUILT` basis; Chester has no year-built |
| Long-open roofing permits | `#/query` + `#/mcp` | Chester permit join: 2,630 published rows; 0 roofing-classified — banner + permit table, not fake roofing rows |
| Agent questions | Donphan in Cursor **or** MCP tab **Run** buttons on hosted URL | Same tools/counts; narrate Chester NULL year-built, 0 roofing-classified, no contractor/BBB |
| MCP-ready | `#/mcp` | Application maps JSON + runnable browser demo + county slug; production agents use `@elephant-xyz/mcp` with the same Parquet |

Legacy hash paths (`#/runs`, `#/coverage`, `#/artifacts`, `#/leads`, `#/permits`) redirect to the panels above.

## Access boundaries

| Required | Forbidden |
|---|---|
| Ingest via `elephant-xyz/skills` / `oracle-node` | Reimplementing county scrapers or a second pipeline |
| Agent reads via `@elephant-xyz/mcp` | Donphan → Neon SQL; Donphan → raw IPFS CLI / S3 / Filebase API |
| Explorer queries DuckDB-wasm (or MCP) over **published** Parquet | Explorer API that holds `DATABASE_URL` to Neon at idle |
| Coverage via IPFS/IPNS | Coverage URLs that are private S3 |
| Skip Sunbiz for PA | Running `sunbiz-corporate-ingest` “for completeness” |
| Public data only in explorer | Publishing non-approved PII without the human publish step |
| Document fallback county per source | Labeling fallback data as Chester |

`use-elephant-query-db` is **operator ingest diagnostics**, not the product query path and not the exploration agent.

## Cost model

| Phase | Allowed spend | Must scale to zero / pause |
|---|---|---|
| **Ingest run** | `oracle-node` workers, S3 artifacts, Neon compute/storage for load/match, Filebase publish, monitoring | Do not leave seed feeders and Neon “always on” after the window |
| **Idle (default)** | Filebase/IPFS pin + IPNS; CloudFront/S3 static explorer (request-priced); MCP cold start on the evaluator’s Cursor — not Oracle’s bill | Neon, RDS, Athena, Amplify SSR, Lambda APIs, Dynamo for query, dedicated DuckDB servers |
| **Demo** | Same as idle + the evaluator’s browser wasm and optional Donphan MCP | Standing up compute “so the demo is faster” |

Idle-cost proof in the explorer: show that queries succeed with Neon paused / unreachable, using only IPNS HTTPS + wasm.

## Out of scope

- Roofing CRM UI, map-pin / GPS interaction design, lead outreach, live owner messaging ([roofing-crm](https://github.com/prismteam-ai/roofing-crm)).
- RAG / Espeon / vector retrieval over parcels.
- `sunbiz-corporate-ingest` and Florida corporate identity as a PA source.
- Watchog hero-facts, Klefki file portals, Hoothoot reporting as primary architecture.
- Machamp as a new batch platform unless an existing Elephant stage already is that workflow.
- NEO / on-chain indexing beyond the query table.
- Elephant.xyz marketing site changes.
- Always-on Oracle-hosted query infrastructure.

## How this would score (self-check)

This section is a **builder checklist** for a later Slowking run — not a score of a fictional candidate.

| Slowking dimension (weight) | Architecture choices that protect it |
|---|---|
| **Functional outcome (40)** | Full Chester (or honest fallback) coverage at county scale; wasm + MCP queries for radius, roof>15y, long-open roofing permits, contractor+BBB, tenure, out-of-area owners; ≥2 ingest runs with deltas and IPNS re-publish; DuckDB+IPFS idle path; Donphan MCP; hosted ops explorer. |
| **Runtime & demo quality (20)** | Public CloudFront URL mapping the demo transcript; no local DuckDB/docker; real rows not fixtures; visible wasm/IPFS loading copy; demo video linked from PR. |
| **Evidence quality (12)** | Provenance columns, CIDs, coverage JSON, run history, `roof_age_basis`, NULL honesty. |
| **Access-boundary compliance (8)** | Skills-only ingest; MCP-only agents; no Neon/raw IPFS from Donphan; no Sunbiz-as-PA. |
| **Implementation quality (7)** | TypeScript explorer/CDK; reuse Elephant schemas and publish gates; no parallel stack. |
| **Kit-usage conformance (5)** | `oracle` + `use-oracle` + listed stage skills; `donphan` + `@elephant-xyz/mcp`; `us-east-2` CDK; no Espeon/Watchog/Klefki/Hoothoot primary. |
| **Reproducibility (4)** | PR lists hosted URL, IPNS names, MCP maps, demo, coverage caveats — evaluator needs no side channel. |
| **Speed (4)** | Delivery time is measured from assignment-sent → latest commit; architecture does not change the clock. |
| **Gates** | PR to designated repo; **deployed** explorer; public credentials (none); demo linked from PR. Local-only = Fail 0. |

Anti-checklist: a beautiful CRM clone, a RAG chatbot, or a perfect local DuckDB notebook **without** a hosted ops explorer over published Chester IPNS artifacts misses the intent and cannot pass.
