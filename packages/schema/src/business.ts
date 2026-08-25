import { z } from 'zod';

import { provenanceTierSchema } from './provenance';

const nullableString = z.string().nullable();
const nullableNumber = z.number().nullable();

/**
 * Registered business records, as Chester County carries them.
 *
 * There is no Elephant business query table to conform to — the published county tables cover
 * properties and property improvements and nothing else — so there is no external contract to
 * match here. The column names are taken from the property table instead: `address_street`,
 * `address_zip`, `county_name`, `parcel_identifier`, `provenance_tier`. A join between the two
 * then reads without a translation step, and the repository does not acquire a second name for
 * anything that already has one.
 *
 * One row per business, not per officer. The upstream publishes a row per business-officer pair —
 * 172,195 Chester rows carrying 102,336 distinct filing numbers — because the same entity repeats
 * once for every Governor, Treasurer and Secretary on file. Loading that shape would have every
 * count in the UI overstate the number of businesses in the county by about seventy percent.
 */
export const businessRecordSchema = z.object({
  /** The Department of State filing number. One per registered entity. */
  business_id: z.string().min(1),
  business_name: z.string().min(1),
  filing_number: z.string().min(1),
  registration_type: nullableString,
  /** VARCHAR rather than DATE, matching the treatment every other published date gets. */
  registration_date: nullableString,
  address_street: nullableString,
  address_city: nullableString,
  address_state: nullableString,
  address_zip: nullableString,
  latitude: nullableNumber,
  longitude: nullableNumber,
  county_name: z.string().min(1),
  /** Resolved by address match against the parcel layer. Null when no single parcel matches. */
  parcel_identifier: nullableString,
  /** The officers the filing names, collapsed from the rows this record was built out of. */
  officer_names: nullableString,
  officer_count: z.number().int().nullable(),
  source_system: z.string().min(1),
  provenance_tier: provenanceTierSchema,
  source_url: nullableString,
  source_fetched_at: nullableString,
  ingest_run_id: z.string().min(1),
});

export type BusinessRecord = z.infer<typeof businessRecordSchema>;

/** Every column the published business Parquet carries, in write order. */
export const allBusinessColumns = [
  'business_id',
  'business_name',
  'filing_number',
  'registration_type',
  'registration_date',
  'address_street',
  'address_city',
  'address_state',
  'address_zip',
  'latitude',
  'longitude',
  'county_name',
  'parcel_identifier',
  'officer_names',
  'officer_count',
  'source_system',
  'provenance_tier',
  'source_url',
  'source_fetched_at',
  'ingest_run_id',
] as const;

export type BusinessColumn = (typeof allBusinessColumns)[number];
