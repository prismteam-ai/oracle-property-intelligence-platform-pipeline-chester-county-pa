# Architecture

## The constraint that shapes everything

The platform must not carry ongoing infrastructure cost by default. That is treated here as a
design property to be made literally true, not a claim to be asserted in a document — so there is
no database, no VPC, no always-on compute, and nothing that bills while idle.

```
Chester County ArcGIS  ──┐
County EnerGov permits ──┼──►  TypeScript pipeline  ──►  DuckDB (staging)  ──►  Parquet
Generated signals      ──┘         (local / CI)                                    │
                                                                                   ▼
                                                                         IPFS + IPNS (Filebase)
                                                                                   │
   Browser  ◄── CloudFront ◄── S3 (static bundle)                                  │
      │                                                                            │
      └────────── DuckDB-WASM reads Parquet over HTTP byte ranges ──────────────────┘
```

The analytical engine is the visitor's own browser tab. Answering a query costs the host nothing,
because no host is involved in answering it.

## Why DuckDB in the browser

The published county query table is a single Parquet file. Parquet is columnar with row-group
statistics, and HTTP supports byte ranges, so DuckDB fetches only the column chunks a query
actually touches rather than the whole file. A `SELECT count(*)` reads footer metadata; a filtered
scan reads a handful of row groups.

Measured against the deployed site: **200 rows in 72 ms** over a 15 MB Parquet.

This only works if the host honours range requests. CloudFront does (verified: `206`, exact byte
count). Range support across public IPFS gateways is inconsistent, which is why the IPFS path pins
Filebase's gateway rather than a generic one — without ranges, DuckDB must download the entire
file per query.

## Cost

Both the Lambda and CloudFront free tiers are perpetual rather than 12-month, so with no VPC, no
NAT gateway, no managed database and no search cluster, the only line that bills is S3 storage:

| Service    | Usage                                  | Monthly |
| ---------- | -------------------------------------- | ------- |
| S3         | ~120 MB site bundle and artifacts      | ~$0.01  |
| CloudFront | Well inside 1 TB egress / 10M requests | $0      |
| Lambda     | Deployment custom resources only       | $0      |

The costly mistakes were avoided deliberately: a VPC would have forced a NAT gateway at roughly
$32/month; a managed graph or relational database would bill continuously; a custom domain would
add a Route 53 hosted zone. The default CloudFront domain is public HTTPS and serves the purpose.

## Findings from deploying

Three problems that only appear once the thing is actually on the internet.

**CloudFront does not compress objects larger than 10 MB.** The DuckDB WASM runtime is about 36 MB,
so it shipped uncompressed — a 36 MB download before the first query could run. The build now gzips
the WASM (`apps/web/scripts/compress-wasm.ts`) and a second `BucketDeployment` uploads it with
`Content-Encoding: gzip`. **35.9 MB → 8.09 MB.** Both halves are required: gzipped bytes served
without the matching header arrive labelled as WebAssembly and fail to instantiate.

**DuckDB-WASM cannot resolve root-relative URLs.** `/dataset/query-table.parquet` fails with
"No files found that match the pattern", which reads like a missing dataset but is a malformed URL
— DuckDB's HTTP filesystem has no notion of the page's origin. Dataset URLs are absolute.

**`BucketDeployment` needs more than its defaults.** Unzipping roughly 150 MB of assets exceeds the
default 128 MB memory and 512 MB ephemeral storage, failing partway through with an opaque error.
Raised to 1024 MB and 2 GiB. Because two deployments share one bucket, pruning is disabled on both
— whichever ran second would otherwise delete the other's objects. Vite content-hashes filenames,
so superseded assets are inert rather than stale.

## Browser requirements

No DuckDB extension is loaded. The native build needs `INSTALL httpfs` to read remote Parquet; the
WASM build has HTTP and Parquet compiled in. This is worth stating because extension loading would
fetch binaries from `extensions.duckdb.org` at runtime — a third-party origin that can be blocked.

Both the `eh` (exception handling) and `mvp` (baseline) bundles ship, and the runtime
feature-detects. Requirements are WebAssembly and Web Workers: Chrome/Edge 90+, Firefox 89+ and
Safari 15+ use `eh`; older engines fall back to `mvp`.

The multithreaded `coi` bundle is deliberately not used. It requires `SharedArrayBuffer` and
therefore COOP/COEP cross-origin isolation headers, which are easy to get subtly wrong and which
break unrelated resources — including the map basemap — when they are. At 72 ms per query,
single-threaded is not the bottleneck.

**Cost of the approach:** roughly 8 MB one-time runtime download, cached thereafter. Slower first
paint than a server-backed application, in exchange for zero standing infrastructure.

## Schema conformance

The published property table carries the 37 columns of the Elephant county query table, in their
published order and with their published types — read directly off the live Lee, Palm Beach,
Miami-Dade, Orange and Santa Clara datasets rather than from documentation. Dates are `VARCHAR`
there, and are `VARCHAR` here, so a consumer's `WHERE last_sale_date > '2015'` behaves identically
against Chester as against any other county.

Twelve columns are added beyond those 37 — owner mailing address, provenance, roof-age basis, run
id. The extension is a strict superset: every one of the 37 keeps its name, type and meaning, so
`SELECT <the 37>` is unaffected. The permit table follows the same rule against its 20 columns,
keeping Elephant's `property_improvement` vocabulary rather than renaming to "permit".

## Repository layout

```
apps/
  web/          Vite + React SPA. DuckDB-WASM query layer, MapLibre map, provenance badges.
  api/          CDK infrastructure (and the API surface as it lands).
packages/
  pipeline/     Ingestion: ArcGIS paging, EnerGov, transform, DuckDB staging, Parquet export.
  schema/       Zod schemas and types for the query tables, provenance and run ledger.
  synthetic/    Deterministic generator for the four unobtainable signals. Isolated on purpose.
  shared/       Geospatial helpers — EPSG:2272 reprojection, haversine, bounding boxes.
  tsconfig/     Shared TypeScript configuration.
```

## Deviations from the golden path

Each of these is a deliberate trade, not an oversight.

| Standard                                                | What we did                                             | Why                                                                                                                                   |
| ------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Amplify Hosting for SPAs                                | S3 + CloudFront via CDK                                 | The Amplify CDK L2 construct is alpha. A static SPA needs no Amplify build pipeline, and stable constructs are the lower-risk path.   |
| Neon as the query database                              | DuckDB + Parquet on IPFS                                | Neon is standing infrastructure that bills continuously, which contradicts the zero-cost requirement. DuckDB satisfies it literally.  |
| OpenSearch + Bedrock for retrieval                      | SQL over Parquet through typed tools                    | Both are standing cost, and the questions here are structured queries over a known schema rather than semantic search over free text. |
| Shared reusable CI workflows                            | `.github/workflows/check.yml`, calling the same scripts | The shared workflow repository is private and unreachable from here. `just check` and CI run the same package.json scripts, in order. |
| Metric registration in the shared lexicon and dashboard | Metrics emitted correctly; registration not possible    | Both target private repositories. Called out rather than silently skipped.                                                            |
| PagerDuty routing key from Secrets Manager              | Error paths log and rethrow; the hook point is explicit | No PagerDuty account exists for this deployment.                                                                                      |
| ESLint across the workspace                             | `tsc --noEmit` and Prettier only                        | `typescript-eslint` 8.x refuses to run on TypeScript 7.0 upstream. Pinning TypeScript back to lint it would be the larger compromise. |
