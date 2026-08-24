# Chester County — IPNS and MCP contracts

Locked before ingest so publish wiring and the hosted explorer do not invent names.

## County identity

| Field | Value |
|---|---|
| Slug | `chester` |
| Display | Chester County |
| State | `PA` |
| FIPS | `42029` |

Fallback slugs (per source only, never silently merged into Chester IPNS): `montgomery`, `delaware`, `bucks`. Coverage JSON always includes `stateCode` and FIPS.

## IPNS names (Filebase)

| Artifact | IPNS name | Gateway (verified) |
|---|---|---|
| Properties query-table Parquet | `oracle-query-table-chester` | `https://ipfs.filebase.io/ipfs/QmZcSkDKh3rYMdR4vEzguHf3TKemNQCwyJeZGC7cZPqbtv` |
| Dataset coverage JSON | `oracle-dataset-coverage-chester` | `https://ipfs.filebase.io/ipns/k51qzi5uqu5di450jpo3vm2zmr0mz0klsws7yak2fvkrgs6csyu9hra0dv41pa` |
| Run history JSON | `oracle-run-history-chester` | `https://ipfs.filebase.io/ipns/k51qzi5uqu5dhavub18szdce2527khmvh5zs5vxa5qqhbwbq32dii2zbmiru7u` |
| Consolidated open data | `oracle-open-data-chester` | `https://ipfs.filebase.io/ipns/k51qzi5uqu5dkufqw7vyai70ir7cj5fi1lrr8tmim2411p8hajjumot9qwnb98` |
| Geo index | `oracle-geo-index-chester` | `https://ipfs.filebase.io/ipns/k51qzi5uqu5dieb81sxl1wzmkv87rd86xyc25c4ndrm3kt31f5ylu4u2893ju5` |
| Permits query-table Parquet | `oracle-permit-table-chester` | `https://ipfs.filebase.io/ipfs/QmTqH6JYjQEMbGPCxrR4YiVE9cK1Ewa7jZHH8yoGnJT8Xu` |

Public consumers use `https://ipfs.filebase.io/ipns/<peer-id>` (or the same gateway MCP uses). Never publish coverage as an S3 URL.

## MCP maps (env; no secrets in git)

After publish, set:

- `PROPERTY_QUERY_TABLE_MAP` — `"chester"` → `https://ipfs.filebase.io/ipfs/QmZcSkDKh3rYMdR4vEzguHf3TKemNQCwyJeZGC7cZPqbtv`
- `DATASET_COVERAGE_MAP` — `"chester"` → `https://ipfs.filebase.io/ipns/k51qzi5uqu5di450jpo3vm2zmr0mz0klsws7yak2fvkrgs6csyu9hra0dv41pa?v=Qmf6WqnKJqeGWxGTXvPjzjpYWDdiLmCHcFCGjQ4EU59gLJ`
- `PERMIT_QUERY_TABLE_MAP` — `"chester"` → `https://ipfs.filebase.io/ipfs/QmTqH6JYjQEMbGPCxrR4YiVE9cK1Ewa7jZHH8yoGnJT8Xu`
- `ORACLE_OPEN_DATA_IPNS_MAP` — `"chester"` → open-data IPNS
- Geo: Chester centroids in `ORACLE_GEO_INDEX_IPNS` (or a documented Chester-specific geo IPNS)

Donphan / agents call `@elephant-xyz/mcp` with `county: "chester"`. The hosted explorer also runs a **browser demo** of four tools against the same Parquet (`listPublishedCounties`, `getOracleDatasetInfo`, `findPropertiesInArea`, `queryPermits`). Direct Neon SQL and raw IPFS/S3 from the exploration agent are access-boundary failures.

## Montgomery (roof-age fallback)

| Artifact | IPNS name | Notes |
|---|---|---|
| Properties query-table | `oracle-query-table-montgomery` | IPNS URL in `packages/config/montgomery.json` |
| Permits | `oracle-permit-table-montgomery` | **Unpublished** — do not demo open permits on Montgomery |

Agents pass `county: "montgomery"` for construction-year roof-age proxy only. Never merge Montgomery rows into Chester IPNS.

## Sunbiz

**Do not run `sunbiz-corporate-ingest`.** Pennsylvania has no Sunbiz. Coverage for `sunbiz` is `skipped` with reason `state != FL`. Keep `has_sunbiz_tenant` NULL.

## `built_year`

Chester County upstream appraisal/GIS does not publish a usable year-built field. Published query-table `built_year` is NULL. **Today:** roof-age demos use **Montgomery** (`YEAR_BUILT`). Permit Parquet is published (2,630 rows). Only 153 SmartGov records are UCC candidates; county GIS well/sewage/Act 247 rows are health/planning. 0 rows are roofing-classified. Do not use this table as countywide UCC or usable roof-age coverage.

## Source of truth in repo

Machine-readable copy: [`packages/config/chester.json`](../../packages/config/chester.json).
Run-history schema: [`run-history.schema.json`](./run-history.schema.json).
