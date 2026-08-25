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

| Service     | Usage                                        | Monthly |
| ----------- | -------------------------------------------- | ------- |
| S3          | ~140 MB site bundle and artifacts            | ~$0.01  |
| CloudFront  | Well inside 1 TB egress / 10M requests       | $0      |
| Lambda      | Agent, deployment, and one daily ingestion   | $0      |
| EventBridge | One scheduled rule                           | $0      |
| SQS         | Ingest dead-letter queue, empty when healthy | $0      |

The costly mistakes were avoided deliberately: a VPC would have forced a NAT gateway at roughly
$32/month; a managed graph or relational database would bill continuously; a custom domain would
add a Route 53 hosted zone. The default CloudFront domain is public HTTPS and serves the purpose.

## The schedule

The story asks for ingestion that is continuous rather than a one-shot load. An EventBridge rule
runs the pipeline in a Lambda every night at 03:20 UTC, and the run lands in the ledger marked
`scheduled_eventbridge` — which is what separates "when did this last refresh" from "did the
schedule actually fire".

**The run writes the dataset into the site bucket.** That is the decision worth recording, because
the obvious alternative is wrong in a way that looks right. `artifactBucket` exists for internal
orchestration storage and is the natural-seeming home, but it is `BLOCK_ALL` and nothing serves it:
a nightly run landing there would advance a ledger no visitor could read and demonstrate continuous
ingestion to an audience of one log group. The SPA already fetches `/dataset/` through CloudFront,
so writing there is what makes the schedule visible with no deploy, no site build and no second set
of credentials. The immutable per-run record still goes to `artifactBucket`, which keeps its role.

The Oracle contract's rule survives that. Consumers still resolve the published tables by IPNS;
what moves here is the copy the site serves through its own CDN, which is how every other byte of
the site is served — not an S3 address handed to a consumer.

Two consequences, both stated rather than left to be discovered:

- **A deploy can move the served data backwards.** `cdk deploy` uploads the dataset bundled into
  the site build, so deploying with a stale local copy overwrites the Lambda's fresher one until
  the next scheduled run. `just refresh` — ingest, stage, deploy — is the operator path that
  avoids it.
- **Cache headers are set on the Lambda's writes.** CloudFront's `CACHING_OPTIMIZED` policy
  defaults to a one-day TTL, so without them a nightly refresh would be invisible until the day
  after it happened. The tables carry `max-age=300` and the ledger `max-age=60, must-revalidate`.

DuckDB's native binding rides as a Lambda layer rather than a container image, and that is also a
cost decision: an image is roughly 180 MB in the CDK assets ECR repository at $0.10/GB-month, which
turns a stated ~$0.01/month into ~$0.02 immediately and about $1.00 after a year of deploys. Layer
storage is not billed. `apps/api/scripts/build-duckdb-layer.ts` assembles it from `node_modules`
with no Docker and no compiler, because the prebuilt platform packages carry no install scripts.

Publishing to IPFS is deliberately not on the schedule. Content-addressed data cannot be withdrawn
once it propagates, so `just publish-live` stays the only thing that publishes and it is still run
by a person.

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

| Standard                                                | What we did                                                                                                               | Why                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Amplify Hosting for SPAs                                | S3 + CloudFront via CDK                                                                                                   | The Amplify CDK L2 construct is alpha. A static SPA needs no Amplify build pipeline, and stable constructs are the lower-risk path.                                                                                                                                                                                                                                                        |
| Neon as the query database                              | DuckDB + Parquet on IPFS                                                                                                  | Neon is standing infrastructure that bills continuously, which contradicts the zero-cost requirement. DuckDB satisfies it literally.                                                                                                                                                                                                                                                       |
| OpenSearch + Bedrock for retrieval                      | SQL over Parquet through typed tools                                                                                      | Both are standing cost, and the questions here are structured queries over a known schema rather than semantic search over free text.                                                                                                                                                                                                                                                      |
| Shared reusable CI workflows                            | `.github/workflows/check.yml`, calling the same scripts                                                                   | The shared workflow repository is private and unreachable from here. `just check` and CI run the same package.json scripts, in order.                                                                                                                                                                                                                                                      |
| Metric registration in the shared lexicon and dashboard | Metrics emitted correctly; registration not possible                                                                      | Both target private repositories. Called out rather than silently skipped.                                                                                                                                                                                                                                                                                                                 |
| PagerDuty routing key from Secrets Manager              | An SNS topic created only when `-c alarmTarget=` supplies one; every alarm routes to it, and to nothing when it is absent | No PagerDuty account exists for this deployment, so the routing key does not either. The action is configuration now rather than a comment naming where one would go: unset, the stack synthesises no topic and no subscription, so the zero-cost default survives. An https endpoint is accepted on the same flag, which is the shape a PagerDuty integration takes the day there is one. |
| ESLint across the workspace                             | `oxlint` at the repository root, alongside `tsc --noEmit` and Prettier                                                    | `typescript-eslint` 8.x refuses to run on TypeScript 7.0, and pinning TypeScript back to lint it would have been the larger compromise. `oxlint` parses TypeScript itself and depends on no TypeScript version at all, so the linter and the compiler are no longer coupled. What it cannot do is type-aware rules, and `tsc --noEmit` already holds that ground.                          |
