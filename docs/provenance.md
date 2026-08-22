# Provenance

Four of the signals this platform surfaces — roof age, roofing permits, contractor identity and
BBB rating — have no lawful public feed in Chester County. The evidence for each is in
[source-constraints.md](./source-constraints.md).

There were two honest options: omit them, or generate them and say so. Omitting them produces a
roofing product that cannot answer the questions a roofing product exists to answer. Generating
them silently would be indistinguishable from fabrication. So they are generated, and every
generated value declares itself — in the data, in the API, and in the interface.

## Tiers

Every record carries `provenance_tier`:

| Tier            | Meaning                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| `authoritative` | Retrieved verbatim from an official public source, with the request URL and timestamp recorded on the row. |
| `derived`       | Computed from authoritative fields — for example a permit's open duration, from two real dates.            |
| `synthetic`     | Generated. No lawful public source exists for this field. **Never source-backed.**                         |

A consumer wanting strictly sourced data filters on `provenance_tier = 'authoritative'` and gets
exactly that, with no further knowledge of this document required.

## What is generated, and what is not

| Field                                                                               | Tier            | Note                                                               |
| ----------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------ |
| Parcel, owner, mailing address, situs, assessed value, sale date/price, coordinates | `authoritative` | Chester County GIS                                                 |
| Well and sewage permits, their dates, statuses and applicants                       | `authoritative` | County Health Department                                           |
| Permit open duration (`days_open`)                                                  | `derived`       | Computed from two real dates                                       |
| Out-of-area owner flag                                                              | `derived`       | Mailing ZIP against the observed in-county ZIP set                 |
| `roof_age_years`                                                                    | `synthetic`     | Always with `roof_age_basis = 'synthetic'`                         |
| Roofing permits                                                                     | `synthetic`     | `source_system = 'synthetic_roofing_permits'`, `is_roofing = true` |
| Contractor name, licence, BBB rating and score on roofing permits                   | `synthetic`     | See safeguards below                                               |

## `built_year` is deliberately never populated

Chester County publishes no year-built column anywhere. It would have been easy to write a
generated value into `built_year`, since the Elephant schema has the column and consumers expect
it — and that is exactly why it is left null.

`built_year` is a field consumers read as assessor-sourced. Putting a generated number in it is
indistinguishable from fabrication, and no badge in a user interface undoes that, because the
column is read by things that never see the interface.

Instead only `roof_age_years` is generated, and it never appears without `roof_age_basis`:

```sql
-- Strictly source-backed roof ages (currently returns nothing for Chester County,
-- which is the honest answer)
SELECT * FROM properties WHERE roof_age_basis <> 'synthetic';
```

`roof_age_basis` takes one of `built_year`, `last_roof_permit`, `construction_year_proxy`,
`synthetic`, or `unknown`. One column, one meaning, impossible to misread.

## Safeguards on generated contractors

**Licence numbers are prefixed `SYNTHETIC-`.** Real Pennsylvania HIC registrations look like
`PA012345`. A generated number in that format could be mistaken for a genuine registration or,
worse, collide with a real contractor's. The prefix makes both impossible.

**Names are composed from Chester County place names plus generic trade words** — "Brandywine Ridge
Roofing LLC". They read as plausible without impersonating any specific business.

**BBB scores and letter grades are internally consistent.** A generated `A+` always carries a score
of 95–100, so sorting by score and sorting by grade agree.

## Determinism

The generator is seeded from each parcel's own UPI (xmur3 hash into a mulberry32 PRNG). There is
no `Math.random()` anywhere in `packages/synthetic`.

A given parcel therefore receives the same roof age on every run, on any machine, with no stored
state. That matters for two reasons: the publication gate compares runs, and a published artifact
that changed every time it was regenerated would be reproducible by nobody.

## Where it lives

Generation is confined to `packages/synthetic/`, invoked as one clearly-named stage in
`packages/pipeline/src/run.ts`. It is deliberately not folded into the source transforms, so the
boundary between what was collected and what was generated is visible in the code as plainly as it
is in the data.

The run summary reports it as its own source on every run, with record counts, rather than letting
generated rows quietly inflate a sourced total.
