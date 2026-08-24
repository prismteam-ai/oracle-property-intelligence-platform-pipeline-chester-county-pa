# Current deploy and operator status

Live reference for the hosted explorer and what is published today. The assignment brief stays in [README.md](../README.md); product intent in [mission.md](./mission.md) and [prd.md](./prd.md).

## Hosted explorer

| | |
|---|---|
| **URL** | https://djlje9mq2cxue.cloudfront.net |
| **Stack** | `OraclePiChesterExplorer` (`us-east-2`) |
| **Local** | `just dev` → http://localhost:5173 |
| **Deploy** | `just deploy` (build explorer, CDK deploy via `infra/`) |

Routes: `#/ingest` (Data Source), `#/query`, `#/mcp`. Legacy paths (`#/runs`, `#/coverage`, `#/artifacts`, `#/leads`, `#/permits`, `#/duckdb`) redirect to the panels above.

MCP chapter deep links (hash after `#/mcp/`): `examples` (default), `properties`, `permits`, `places`, `coverage`.

## Explorer behavior (this repo)

| View | What it proves today |
|---|---|
| **Data Source** | KPI strip (folios, municipalities, ingest windows, **Idle**); tabs **Coverage** (records by source + live DuckDB counts), **History** (run-history IPNS), **Artifacts** (IPNS/CID links), **Constraints** (field limits from config) |
| **Query** | DuckDB-wasm over published Parquet in the browser; Chester **5 mi West Chester** default; **permit join** to parcels in radius (banner + permit table); Montgomery **roof ≥ 15y** via `YEAR_BUILT` proxy; tenure / owner-location filters show **n/a** (omitted on purpose) |
| **MCP** | Copyable **application maps** JSON for `@elephant-xyz/mcp`; README **example questions**; **Run** buttons for a browser demo (`listPublishedCounties`, `getOracleDatasetInfo`, `findPropertiesInArea`, `queryPermits`, `queryPlaces` unpublished refusal) — not a hosted MCP server in the IDE |

First DuckDB query or MCP **Run** shows visible loading copy: wasm + IPFS fetch (~20s on cold start). Queries reuse a cached wasm instance on later runs in the same tab.

## Repo layout and CI

| Path | Role |
|---|---|
| `packages/config/` | Chester/Montgomery publication contract (`chester.json`, `montgomery.json`), coverage helpers, Vitest locks |
| `packages/explorer/` | React + DuckDB-wasm SPA |
| `infra/` | CDK `OraclePiChesterExplorer` (S3 + CloudFront, `us-east-2`) |
| `.github/workflows/ci.yml` | `npm ci`, `npm test`, `npm run typecheck` on push/PR to `main` and `oracle-ui` |

Local checks: `npm test` and `npm run typecheck` at repo root.

## Published coverage (today)

Machine-readable counts: [`packages/config/chester.json`](../packages/config/chester.json), [`packages/config/montgomery.json`](../packages/config/montgomery.json).

| County | Role | Published today (approx.) |
|---|---|---|
| **Chester** | **Primary** — incremental ingest, map/radius, run history | 154,497 appraisal folios (58/73 munis; 154,040 geocoded); **no `built_year`**; owner/sale **omitted on purpose**; **permits published** (2,630 rows: 153 West Chester SmartGov UCC, 1,235 well, 1,036 sewage, 206 Act 247; 0 roofing-classified; municipal UCC is West Chester only) |
| **Montgomery** | **Roof-age demo only** — `YEAR_BUILT` construction-year proxy from PASDA | 26,444 appraisal folios (11/62 munis); ~93% with `built_year` (not last reroof); **permits unpublished** |

Ingest runs in [`elephant-pipeline`](https://github.com/elephant-xyz/elephant-pipeline), not this repo. Full demo strategy: [`elephant-pipeline/docs/challenge-demo-strategy.md`](https://github.com/elephant-xyz/elephant-pipeline/blob/main/docs/challenge-demo-strategy.md).

## Demo rules

- **Chester** for the pipeline story, map center, and radius search. Default county in the explorer is Chester (real).
- **Montgomery** for “roofs older than 15 years” using construction-year as a proxy (not last reroof). Chester has no year-built — MCP sample prompts on Chester (real) send that transcript question to `county: "montgomery"`.
- Chester **permit records are published** (2,630 rows). Do not call them roofing UCC: 153 West Chester SmartGov UCC; 1,235 well; 1,036 sewage; 206 Act 247; 0 roofing-classified. Municipal UCC is West Chester only. Montgomery permits stay unpublished.
- Owner, mailing, and sale are omitted on purpose on the published Chester table until pipeline republishes them.
- Document gaps in run history and narration.

## Documentation map

| Doc | Purpose |
|---|---|
| [mission.md](./mission.md) | Product mission — idle-cheap proof, honest coverage |
| [prd.md](./prd.md) | Explorer PRD — three views, filters, MCP browser demo, component contract |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture, IPNS/MCP contracts, evaluation gate |
| [OPERATOR_INTAKE.md](./OPERATOR_INTAKE.md) | Locked `onboard-county` answers for Chester |
| [PIPELINE_LAYOUT.md](./PIPELINE_LAYOUT.md) | Where ingest runs; sibling repo + this repo layout |
| [contracts/](./contracts/) | IPNS names, run-history schema, MCP maps |
