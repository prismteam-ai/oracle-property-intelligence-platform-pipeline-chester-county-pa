# Source constraints

Every upstream this pipeline reads, what it supplies, and — where it supplies nothing — the
evidence for why. Each finding below was produced by calling the endpoint, not by reading
documentation about it.

## Summary

| Signal                               | Available          | Source                                          |
| ------------------------------------ | ------------------ | ----------------------------------------------- |
| Property / parcel records            | ✅ 193,232         | Chester County GIS                              |
| Coordinates                          | ✅ 193,015 (99.9%) | Chester County GIS                              |
| Owner name and mailing address       | ✅ 192,706         | Chester County GIS                              |
| Last sale date and price             | ✅ 182,120         | Chester County GIS                              |
| Permits with open/close dates        | ✅ 49,158          | Chester County Health Dept (EnerGov)            |
| Registered business records          | ✅ 102,336         | PA Dept of State, via the PA Open Data Portal   |
| Contractor identity on those permits | ✅                 | Chester County Health Dept (EnerGov)            |
| Year built                           | ⚠️ 7,102           | Planning Commission; new builds 2018–2022 only  |
| **Roof age, county-wide**            | ❌                 | No assessor year built and no roofing permits   |
| **Roofing permits**                  | ❌                 | Issued municipally; portals disallow automation |
| **Contractor registry**              | ❌                 | State registry blocks non-browser clients       |
| **BBB ratings**                      | ❌                 | No public API; terms prohibit collection        |

Where a signal is unavailable it is generated instead, and every generated value is marked as such.
Where a real source exists it always wins: the 7,102 parcels with a county-published year built
keep it, and nothing generated is written over them. See [provenance.md](./provenance.md).

---

## Available sources

### Chester County GIS — Parcels (assessor)

```
https://services.arcgis.com/G4S1dGvn7PIgYd6Y/arcgis/rest/services/Parcels_owners/FeatureServer/0
```

Public ArcGIS REST service. No authentication, no API key, no rate limit encountered.
194,715 features, of which 175,960 are residential. `maxRecordCount` is 2,000, so a full pull is
roughly 98 paged requests taking about 60 seconds.

Supplies `UPI` (the county's parcel key, and the join key for everything downstream), owner names,
owner mailing address, situs address, assessed and land value, last sale price, deed recording
date, land-use and class codes, municipality, acreage, and `XCOORD`/`YCOORD`.

**Coordinates are in EPSG:2272** (NAD83 / Pennsylvania South, US survey feet), not lat/lon. They
are reprojected during ingestion; conversions landing outside the county envelope are rejected
rather than emitted, because a bad projection silently puts pins in the Atlantic and corrupts
every radius query that touches them. 226 parcels fail this check and are retained without
coordinates — queryable, not mappable.

**Duplicate keys.** The service publishes one feature per _polygon_, not per parcel, so a parcel
divided by a road or stream arrives as several features sharing a UPI. Observed: 2,131 rows across
645 UPIs, byte-identical apart from `OBJECTID`. These are reconciled to one row per parcel,
preferring the row carrying geometry, then the lowest source id so reruns are deterministic.

**Incremental refresh.** Three date columns exist (`MODIFY_DATE`, `CREATE_DATE`, `ACTIVE_DATE`) but
`MODIFY_DATE` is sparsely populated and null on records that demonstrably changed recently. It is
not a usable watermark, so a windowed refresh is not possible against this layer.

**Every run is therefore a full pull — but change is measured per row, not per source.** The two are
separate problems and only the first is blocked by the watermark. `diffAgainstParquet()` hashes each
row over its content columns and diffs it against the same row in the previous run's published
Parquet, which is already on disk and is read in place. All four figures — inserted, updated,
unchanged, removed — are measured; none is assumed. Diffing 193,229 parcels takes 137 ms against a
run that takes about 70 seconds.

Two columns are excluded from the hash because they change on every run by construction:
`ingest_run_id` and `source_fetched_at`. A third, `request_identifier`, had to join them once the
diff was real: it carries the county's ArcGIS `OBJECTID`, and the county rebuilds the parcel layer
wholesale on each publish. The identifiers observed on 22 August spanned 120,597,121–120,791,915 and
those on 25 August spanned 120,791,916–120,986,713 — two blocks that do not overlap at all. Hashing
it reported the entire county as edited every time the county pressed publish, and buried the 2,149
parcels that had genuinely changed.

The `Site_Address_Points` layer (246,929 points, joins on `UPI`) does carry a reliable
`LAST_EDIT_DATE` and is the better watermark for narrowing the _fetch_, which remains a full pull.

**Licensing.** Published under CC BY-NC-SA, and the county GIS Access Policy restricts
redistribution without written consent. Attribution is carried on every record and displayed in
the UI. Commercial licensing is available from Chester County GIS Services.

### Chester County Health Department — Well and Sewage Permits (Tyler EnerGov)

```
.../EnerGov_Services/EnerGov_Data_D_CL2/MapServer/11   WellPermits    18,297
.../EnerGov_Services/EnerGov_Data_D_CL2/MapServer/12   SewagePermits  32,110
```

These are Health Department permits, not construction permits. They are ingested because they are
the only genuinely parcel-linked permit records the county publishes, and they carry real
applicant names and real open and close dates. That makes them the sourced proof that the permit
data model, the UPI join and the open-duration logic all work against real records — independent
of any generated roofing data.

The two layers are near-identical but not interchangeable: the application-date column is
`AppDate` on wells and `App_Date` on sewage. Reading the wrong one yields a null column and a
permit that appears never to have been applied for.

**Statuses are department-prefixed** (`HD - Issued`, `HD - Approved`, `HD - Expired`). Exact-string
comparison against a list of open statuses matches nothing and classifies the entire county as
closed. Open/closed is determined by stripping the prefix and testing against a closed list of
_terminal_ statuses, so an unrecognised status reads as open.

A third layer, `EnerGov_History_D_CL2`, was evaluated and rejected: its `WORKCLASS` column contains
opaque GUIDs with no published lookup table, making the records untypeable.

**The same permit is published more than once.** Both layers republish a permit as several
features, exactly as the parcel layer republishes a parcel: 1,249 excess rows across 1,100 permit
ids, one of them carrying 31 copies of a single permit. Left alone they overstate every permit
count and hand the CRM the same open permit twelve times as twelve leads. One row per permit id is
kept, preferring the most complete. 1,066 of the groups are byte-identical and lose nothing; the
remaining 34 disagree on `contractor_name`, where the county attributes one permit to two parties,
and reconciling those keeps one name and discards the other. That number is reported on every run
rather than folded into the total.

### PA Department of State — Registered Businesses (PA Open Data Portal)

```
https://data.pa.gov/resource/xvd7-5r2c.json  → HTTP 200, no key, no auth
https://file.dos.pa.gov/search/business      → HTTP 403 (non-browser client)
```

172,195 rows for Chester County carrying **102,336 distinct filing numbers**, attributed to the
Department of State and licensed as a public domain work. Every row carries a street address and
most carry a geocode.

**The obvious route is the wrong one.** The Department of State's own search at `file.dos.pa.gov`
refuses every non-browser client and names automated agents in its `robots.txt`, which is exactly
the pattern that put the HICPA registry in the unavailable list below. Recording that 403 and
filing business records beside it would have looked rigorous and been false: the same agency
publishes the same registrations, unauthenticated and public domain, one request away. A source
declared unavailable while it answers on the first request is a worse error than one declared
available and never read.

**One row per business-officer pair, not per business.** An entity with four officers appears four
times with its own fields repeated, which is where 172,195 becomes 102,336. They are folded into
one record per filing, keeping the officers as a sorted list so a rerun over unchanged data is
byte-identical.

**Businesses are placed by coordinate, not by address.** The parcel layer publishes
`address_street` and nothing else — `address_city` and `address_zip` are null on all 193,232 rows —
and it writes `721 N FRANKLIN ST` where the registry writes `835 West Chester Pike, Second Floor`.
Joining those needs full address standardisation, and standardising two files into agreement
manufactures matches that are not there. Both sides are geocoded, so geography is the key they
genuinely share. A business is placed only when exactly one parcel lies within 50 m: 70,558 have a
nearest parcel that close, but only **25,168 have just one**, and taking the nearest of several
would attach a named business to a neighbour's parcel. The rest are published with a null parcel,
exactly as an unmatched permit is.

**A registration is not a tenancy.** It proves a business was formed at an address, not that it
trades there today. Statutory limits on removing dissolved entities mean the file lists more active
businesses than exist, and many filings carry a registered agent or accountant address rather than
a premises. `has_sunbiz_tenant` should be read as "a business is registered here", which is the
question the Elephant column actually asks.

---

## Unavailable sources

### Roofing permits — issued municipally, not by the county

Pennsylvania delegates building permits to municipalities under the Uniform Construction Code.
**Chester County issues no building permits at all.** All 2,582 items in the county's ArcGIS
organisation were searched for `permit`, `building` and `roof`; no building-permit layer exists.

That leaves 73 separate municipal systems. West Chester Borough — the municipality the demo
centres on — runs a SmartGov portal whose `robots.txt` disallows exactly the paths holding permit
records:

```
User-agent: *
Disallow: /PermittingPublic/
Disallow: /Parcels/
Disallow: /ApplicationPublic/
```

No JSON or REST interface was found (four candidate paths returned 404). Automated collection is
explicitly disallowed. The compliant routes are a Right-to-Know Law request to the Borough or a
data-sharing agreement with its Building & Housing Department.

### Contractor registry — PA Attorney General (HICPA)

```
https://hicsearch.attorneygeneral.gov/     → HTTP 403
https://www.attorneygeneral.gov/hicsearch/ → HTTP 403, redirect to /blocked/
```

Home Improvement Contractor registration is mandatory in Pennsylvania for anyone performing more
than $5,000 of work per year, so essentially every legitimate roofer is in this registry — and it
is searchable by county, which is exactly the filter a county-scoped product wants.

The entire `attorneygeneral.gov` estate sits behind a WAF that rejects any non-browser user agent.
There is no documented API and no bulk export. A Right-to-Know request to the Bureau of Consumer
Protection for the registrant list, refreshed periodically, is the only compliant route.

### BBB contractor ratings

```
https://api.bbb.org/api/orgs/search  → HTTP 401 (partner-gated)
https://www.bbb.org/robots.txt       → Cloudflare interstitial
```

An API exists but is partner-gated with no self-serve access. The public site returns a Cloudflare
challenge even for `robots.txt`, and the terms of use prohibit automated collection. Third-party
BBB scrapers exist; using one relocates the terms-of-use problem rather than solving it.

**No compliant programmatic path exists.** If contractor reputation were required for production,
the defensible substitute is a score built from HICPA registration status, Department of State
good standing, and permit close-rate derived from the pipeline's own permit history.

### Year built / roof age

**Absent from the assessment roll.** Confirmed against the layer backed by the county's own Tyler
iasWorld CAMA system — the assessment system of record — not merely against the public copy, so
the column is genuinely unpublished rather than filtered out.

**One real source exists, and it is ingested.** The Planning Commission's `Residential_Construction`
layer publishes 7,190 UPI-linked points carrying a construction year, field alias "Year Built",
covering new-home construction 2018–2022 and last edited 2024-03. 7,102 of them match a parcel in
the assessment layer — 3.7% of the county. Those parcels carry a real `built_year` and a roof age
derived from it (`roof_age_basis = 'construction_year_proxy'`).

Ingesting it does not solve roof age county-wide, and it was tempting to file the layer under
"partial substitute" and generate everything uniformly instead. That would have been the wrong
call: a real year for 3.7% of parcels is worth more to a consumer than a uniform generated one, and
a source declared available but never read is indistinguishable from a source that does not exist.

The remaining 186,127 parcels have no year built from any source. Their `built_year` stays null and
their roof age, where they have one, is generated and flagged.

---

## Fallback counties

Every source records per-source which county it actually covered, and the UI renders a `fallback`
tag when one did not cover Chester. **No fallback has ever fired:** every loaded dataset covers
Chester County, on every run in the ledger.

That claim is worth stating precisely, because it is weaker than it looks. `PRIMARY_COUNTY` is a
module constant and each source's coverage is asserted rather than computed, so what the code
demonstrates is that the schema, the CLI and the UI all carry fallback coverage correctly — not
that a fallback fetch has been exercised against a neighbouring county's endpoint. Saying "the
pipeline supports falling back" would overstate that.

Fallback would not have helped for the unavailable signals in any case. Municipal permitting
is a structural property of Pennsylvania, not a quirk of one county — a survey of Bucks County
found no county-level permit layer across all 512 of its GIS services, and of twelve municipalities
examined, exactly one published a searchable issued-permit database.
