# Locked operator intake — Chester County, PA

Answers for `onboard-county` so ingest does not re-ask and does not run Florida-only stages.

| Question | Answer |
|---|---|
| County + slug | Chester County, PA — `chester` (FIPS `42029`) |
| Fallbacks | Per source only: Montgomery → Delaware → Bucks. Never label fallback rows as Chester. |
| Seed | Research bulk parcel roll in `county-discovery`; stage `data/seeds/chester.csv` in **elephant-pipeline**. **Pilot = West Chester Borough (GIS MUNI 1, 4,096 parcels) + Coatesville City (GIS MUNI 16, 3,755 parcels) = 7,851.** Not the full county. A 5-mile radius around West Chester does not include Coatesville. |
| Sources | Discovery determines appraiser + permit vendor. **BBB yes. Sunbiz no.** Overture places yes. |
| Scope | **Pilot seed:** West Chester + Coatesville (7,851 parcels). **Published today:** 58 municipalities, 154,497 folios (`packages/config/chester.json`). ≥2 ingest windows recorded on IPNS. Full-county Chester is later. |
| US egress | Required before scrape if the operator is outside the US. |
| Database | Pipeline default (local Postgres or `DATABASE_URL` for ingest). **Pause/stop after publish.** Demo queries use IPNS + DuckDB-wasm / MCP. |
| Existing assets | Check `Counties-trasform-scripts` for Chester/PA before rewriting transforms. |
| Publish | Yes: Filebase IPNS names in `packages/config/chester.json`. Human approve PII publish (`--dry-run` then human). |
| MCP | Wire `chester` into maps after IPNS exists. Explorer is public; no Cognito. |

## Explicit skip

`sunbiz-corporate-ingest` is **out of scope**. Coverage row: `source=sunbiz`, `status=skipped`, `skipReason=state != FL`.

## Field limitations — Chester query table

| Field | Status | Notes |
|---|---|---|
| `built_year` | NULL by design | Chester GIS has no usable year-built. Roof-age demos use **Montgomery** (`YEAR_BUILT`, ~93%). |
| `owner_name`, mailing, `last_sale_date` | **Omitted on purpose** (0/154,497) | Tenure and out-of-area owner beats are not scored on Chester until pipeline republishes. Explorer shows **n/a**, not a silent failure. |
| Permits | **Published** (2,630 rows) | 153 West Chester SmartGov UCC; 1,235 well; 1,036 sewage; 206 Act 247; **0 roofing-classified**. Not countywide UCC. |
| Contractor / BBB | Unpublished | Do not invent on permit or property rows. |

Do not invent year-built, sale dates, or owner identity from missing source data.

Machine-readable copy: `packages/config/chester.json` → `sources.appraisal.fieldLimitations` and `sources.permits`.
