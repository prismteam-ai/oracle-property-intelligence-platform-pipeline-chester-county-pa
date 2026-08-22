import type { PropertyRecord } from '@oracle/schema';
import { ProvenanceTier, RoofAgeBasis } from '@oracle/schema';
import { stateplaneToWgs84 } from '@oracle/shared';

import { queryAllFeatures, type ArcGisFeature } from '../arcgis';
import { PARCELS } from './catalog';

/**
 * Attribute columns requested from the parcel layer.
 *
 * Explicit rather than `*`: the layer carries 58 columns and a full 194,715-row pull moves
 * meaningfully faster when we ask only for what the schema actually consumes.
 */
export const PARCEL_FIELDS = [
  'OBJECTID',
  'UPI',
  'LOC_ADDRESS',
  'OWN1',
  'OWN2',
  'ADDR1',
  'ADDR2',
  'ADDR3',
  'ZIP1',
  'TOT_ASSESS',
  'LOT_ASSESS',
  'PROP_ASSESS',
  'LAST_SALE_PRICE',
  'DEED_REC_DATE',
  'XCOORD',
  'YCOORD',
  'CLASS',
  'LUC',
  'MUNI',
  'ACRE_PLAN_TOT',
  'SQFT_PLAN_TOT',
].join(',');

interface ParcelAttributes {
  OBJECTID: number;
  UPI: string | null;
  LOC_ADDRESS: string | null;
  OWN1: string | null;
  OWN2: string | null;
  ADDR1: string | null;
  ADDR2: string | null;
  ADDR3: string | null;
  ZIP1: string | null;
  TOT_ASSESS: number | null;
  LOT_ASSESS: number | null;
  PROP_ASSESS: number | null;
  LAST_SALE_PRICE: number | null;
  DEED_REC_DATE: number | null;
  XCOORD: number | null;
  YCOORD: number | null;
  CLASS: string | null;
  LUC: string | null;
  MUNI: number | null;
  ACRE_PLAN_TOT: number | null;
  SQFT_PLAN_TOT: number | null;
}

const trim = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const cleaned = value.trim();
  return cleaned.length === 0 ? null : cleaned;
};

/** Epoch milliseconds to `YYYY-MM-DD`. Elephant stores dates as VARCHAR; we match that. */
const toIsoDate = (epochMs: number | null): string | null => {
  if (epochMs === null || !Number.isFinite(epochMs)) return null;
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

/** Collapse whitespace and case so two spellings of one address compare equal. */
const normaliseAddress = (value: string | null): string | null =>
  value === null ? null : value.replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * The county packs city and state into one mailing line, e.g. `"DOWNINGTOWN PA"`.
 * Split only when the line genuinely ends in a two-letter state token, so a city whose name ends
 * in a short word is never truncated.
 */
function splitMailingCityState(line: string | null): {
  city: string | null;
  state: string | null;
} {
  if (line === null) return { city: null, state: null };

  const match = /^(.*?)[\s,]+([A-Z]{2})$/.exec(line.trim().toUpperCase());
  if (match === null) return { city: line, state: null };

  const city = trim(match[1] ?? null);
  return { city, state: match[2] ?? null };
}

/**
 * Chester County's `CLASS` codes, mapped to the Elephant `property_type` vocabulary.
 * Anything unmapped stays null rather than being guessed into a category.
 */
const CLASS_TO_PROPERTY_TYPE: Record<string, string> = {
  R: 'Residential',
  C: 'Commercial',
  I: 'Industrial',
  A: 'Agricultural',
  U: 'Utility',
  V: 'Vacant Land',
  E: 'Exempt',
};

export function transformParcel(
  feature: ArcGisFeature<ParcelAttributes>,
  runId: string,
  fetchedAt: string,
): PropertyRecord | null {
  const a = feature.attributes;
  const parcelId = trim(a.UPI);

  // UPI is the join key for every downstream relationship. A parcel without one cannot be
  // reconciled against permits and would fail the publication gate, so drop it here and let the
  // run summary report the shortfall rather than publishing an unjoinable row.
  if (parcelId === null) return null;

  const point = stateplaneToWgs84(a.XCOORD, a.YCOORD);
  const situs = trim(a.LOC_ADDRESS);
  const mailingStreet = trim(a.ADDR1);

  const ownerNames = [trim(a.OWN1), trim(a.OWN2)].filter((n): n is string => n !== null);
  const mailing = splitMailingCityState(trim(a.ADDR2));
  const situsKey = normaliseAddress(situs);
  const mailingKey = normaliseAddress(mailingStreet);
  const ownerOccupied = situsKey !== null && mailingKey !== null ? situsKey === mailingKey : null;

  return {
    // --- Elephant query-table columns ---
    property_id: `chester-${parcelId}`,
    property_cid: null,
    request_identifier: String(a.OBJECTID),
    parcel_identifier: parcelId,
    source_system: PARCELS.system,
    county_name: PARCELS.county,
    state_code: 'PA',
    address_street: situs,
    address_city: null,
    address_zip: null,
    latitude: point?.latitude ?? null,
    longitude: point?.longitude ?? null,
    lot_size_acre: a.ACRE_PLAN_TOT,
    lot_area_sqft: a.SQFT_PLAN_TOT,
    exterior_wall_material: null,
    roof_covering_material: null,
    property_type: a.CLASS === null ? null : (CLASS_TO_PROPERTY_TYPE[a.CLASS.trim()] ?? null),
    property_usage_type: trim(a.LUC),
    // Absent from the assessment roll. Filled later only for parcels the Planning Commission
    // construction layer covers; everywhere else it stays null and the synthetic stage supplies a
    // flagged roof age instead, never a year.
    built_year: null,
    livable_floor_area: null,
    total_area: a.SQFT_PLAN_TOT,
    assessed_value: a.TOT_ASSESS,
    market_value: null,
    land_value: a.LOT_ASSESS,
    avm_value: null,
    owner_name: ownerNames[0] ?? null,
    owners_text: ownerNames.length > 0 ? ownerNames.join(' & ') : null,
    owner_count: ownerNames.length > 0 ? ownerNames.length : null,
    owner_occupied: ownerOccupied,
    last_sale_date: toIsoDate(a.DEED_REC_DATE),
    last_sale_price: a.LAST_SALE_PRICE,
    subdivision: null,
    has_permits: null,
    permit_count: null,
    has_sunbiz_tenant: null,
    has_bbb_contractor: null,
    hoa_flag: null,

    // --- Chester extensions ---
    owner_mailing_street: mailingStreet,
    owner_mailing_city: mailing.city,
    owner_mailing_state: mailing.state ?? trim(a.ADDR3),
    owner_mailing_zip: trim(a.ZIP1),
    // Resolved after load: the in-county ZIP set is derived from owner-occupied parcels rather
    // than hardcoded, so the classification calibrates itself from the data.
    owner_is_out_of_area: null,
    municipality: a.MUNI === null ? null : String(a.MUNI),
    roof_age_years: null,
    roof_age_basis: RoofAgeBasis.Unknown,
    provenance_tier: ProvenanceTier.Authoritative,
    source_url: PARCELS.baseUrl,
    source_fetched_at: fetchedAt,
    ingest_run_id: runId,
  };
}

export interface ParcelFetchResult {
  fetched: number;
  transformed: number;
  skippedMissingUpi: number;
  skippedBadGeometry: number;
}

/**
 * Pull parcels, transforming each page as it arrives.
 *
 * Streams through `onPage` rather than returning an array: at 194,715 records with 49 columns,
 * accumulating first would cost hundreds of megabytes of heap for no benefit, since every
 * consumer writes straight to DuckDB anyway.
 */
export async function fetchParcels(
  runId: string,
  onPage: (records: PropertyRecord[]) => Promise<void>,
  maxRecords?: number,
): Promise<ParcelFetchResult> {
  const fetchedAt = new Date().toISOString();
  const result: ParcelFetchResult = {
    fetched: 0,
    transformed: 0,
    skippedMissingUpi: 0,
    skippedBadGeometry: 0,
  };

  const pages = queryAllFeatures<ParcelAttributes>(PARCELS.baseUrl, {
    outFields: PARCEL_FIELDS,
    returnGeometry: false,
    ...(maxRecords === undefined ? {} : { maxRecords }),
  });

  for await (const page of pages) {
    const transformed: PropertyRecord[] = [];

    for (const feature of page) {
      result.fetched += 1;
      const record = transformParcel(feature, runId, fetchedAt);
      if (record === null) {
        result.skippedMissingUpi += 1;
        continue;
      }
      if (record.latitude === null) result.skippedBadGeometry += 1;
      transformed.push(record);
    }

    result.transformed += transformed.length;
    await onPage(transformed);
  }

  return result;
}
