import { z } from 'zod';

import { provenanceTierSchema, roofAgeBasisSchema } from './provenance';

const nullableString = z.string().nullable();
const nullableNumber = z.number().nullable();
const nullableBool = z.boolean().nullable();

/**
 * The 37 columns of the Elephant county query table, in their published order.
 *
 * This ordering and these names are not ours to choose — they were read directly off the live
 * published datasets (Lee, Palm Beach, Miami-Dade, Orange, Santa Clara) with DuckDB `DESCRIBE`.
 * Matching them exactly is what lets any existing Elephant consumer — the MCP server, donphan,
 * an analyst with a DuckDB shell — query Chester County with no code change at all.
 *
 * Dates are VARCHAR rather than DATE in the published schema. We preserve that rather than
 * "improving" it, because a consumer's `WHERE last_sale_date > '2015'` must behave identically
 * against Chester as it does against Lee.
 */
export const elephantQueryTableColumns = [
  'property_id',
  'property_cid',
  'request_identifier',
  'parcel_identifier',
  'source_system',
  'county_name',
  'state_code',
  'address_street',
  'address_city',
  'address_zip',
  'latitude',
  'longitude',
  'lot_size_acre',
  'lot_area_sqft',
  'exterior_wall_material',
  'roof_covering_material',
  'property_type',
  'property_usage_type',
  'built_year',
  'livable_floor_area',
  'total_area',
  'assessed_value',
  'market_value',
  'land_value',
  'avm_value',
  'owner_name',
  'owners_text',
  'owner_count',
  'owner_occupied',
  'last_sale_date',
  'last_sale_price',
  'subdivision',
  'has_permits',
  'permit_count',
  'has_sunbiz_tenant',
  'has_bbb_contractor',
  'hoa_flag',
] as const;

export type ElephantQueryTableColumn = (typeof elephantQueryTableColumns)[number];

/**
 * Columns this pipeline adds beyond the Elephant 37.
 *
 * Deliberately a superset, never a mutation: every one of the 37 keeps its name, type and
 * meaning, so `SELECT <the 37>` behaves identically here and on any other county. The additions
 * carry information Chester County genuinely publishes that the base schema has nowhere to put
 * (owner mailing address, which is what makes out-of-area owner questions answerable), plus the
 * provenance columns that let a consumer separate sourced fact from generated value.
 */
export const chesterExtensionColumns = [
  'owner_mailing_street',
  'owner_mailing_city',
  'owner_mailing_state',
  'owner_mailing_zip',
  'owner_is_out_of_area',
  'municipality',
  'roof_age_years',
  'roof_age_basis',
  'provenance_tier',
  'source_url',
  'source_fetched_at',
  'ingest_run_id',
] as const;

export type ChesterExtensionColumn = (typeof chesterExtensionColumns)[number];

export const propertyRecordSchema = z.object({
  // --- Elephant query-table columns (exact names, exact order) ---
  property_id: z.string().min(1),
  property_cid: nullableString,
  request_identifier: nullableString,
  parcel_identifier: z.string().min(1),
  source_system: z.string().min(1),
  county_name: z.string().min(1),
  state_code: z.string().length(2),
  address_street: nullableString,
  address_city: nullableString,
  address_zip: nullableString,
  latitude: nullableNumber,
  longitude: nullableNumber,
  lot_size_acre: nullableNumber,
  lot_area_sqft: nullableNumber,
  exterior_wall_material: nullableString,
  roof_covering_material: nullableString,
  property_type: nullableString,
  property_usage_type: nullableString,
  built_year: z.number().int().nullable(),
  livable_floor_area: nullableNumber,
  total_area: nullableNumber,
  assessed_value: nullableNumber,
  market_value: nullableNumber,
  land_value: nullableNumber,
  avm_value: nullableNumber,
  owner_name: nullableString,
  owners_text: nullableString,
  owner_count: z.number().int().nullable(),
  owner_occupied: nullableBool,
  last_sale_date: nullableString,
  last_sale_price: nullableNumber,
  subdivision: nullableString,
  has_permits: nullableBool,
  permit_count: z.number().int().nullable(),
  has_sunbiz_tenant: nullableBool,
  has_bbb_contractor: nullableBool,
  /** NULL in every published Elephant county by design. Kept for schema parity. */
  hoa_flag: nullableBool,

  // --- Chester extensions ---
  owner_mailing_street: nullableString,
  owner_mailing_city: nullableString,
  owner_mailing_state: nullableString,
  owner_mailing_zip: nullableString,
  /** Owner's mailing address is outside the property's own municipality. */
  owner_is_out_of_area: nullableBool,
  municipality: nullableString,
  roof_age_years: z.number().int().nullable(),
  roof_age_basis: roofAgeBasisSchema,
  provenance_tier: provenanceTierSchema,
  source_url: nullableString,
  source_fetched_at: nullableString,
  ingest_run_id: z.string().min(1),
});

export type PropertyRecord = z.infer<typeof propertyRecordSchema>;

/** Every column the published Parquet carries, in write order. */
export const allPropertyColumns = [
  ...elephantQueryTableColumns,
  ...chesterExtensionColumns,
] as const;
