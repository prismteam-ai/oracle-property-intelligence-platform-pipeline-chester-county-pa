import { queryAllFeatures, type ArcGisFeature } from '../arcgis';
import { RESIDENTIAL_CONSTRUCTION } from './catalog';

/**
 * County Planning Commission residential construction — the only authoritative year built the
 * county publishes.
 *
 * The assessor's parcel layer carries no year-built column, which is why roof age is generated for
 * most of the county. This layer is the exception: 7,190 new-home records covering 2018–2022,
 * keyed by the same UPI the parcel layer uses. It is a narrow slice — under four percent of
 * parcels — but it is real, and a real year for four percent is worth more to a consumer than a
 * generated year for all of it.
 *
 * Roof age derived from it is stamped `roof_age_basis = 'construction_year_proxy'` rather than
 * `'built_year'`: the value is a genuine construction year, but the inference "the original roof
 * is still on the house" is ours, not the county's. On stock built within the last eight years
 * that inference is close to safe, which is exactly why this source and not the assessment roll.
 */

/**
 * ArcGIS truncates field names at 31 characters, which is why the year column reads as
 * `..._Yea`. The alias the server publishes for it is "Year Built".
 */
const CONSTRUCTION_FIELDS = ['Parcels_UPI', 'Annual_HomeConstruction_csv_Yea'].join(',');

interface ConstructionAttributes {
  Parcels_UPI: string | null;
  Annual_HomeConstruction_csv_Yea: number | null;
}

/**
 * Bounds on a plausible construction year.
 *
 * The layer currently spans 2018–2022, but hardcoding that would silently drop rows the moment
 * the county extends it. These bounds only reject values that cannot be a year at all.
 */
const EARLIEST_YEAR = 1600;
const LATEST_YEAR = new Date().getUTCFullYear() + 1;

export interface ConstructionYear {
  parcel_identifier: string;
  built_year: number;
}

export function transformConstructionYear(
  feature: ArcGisFeature<ConstructionAttributes>,
): ConstructionYear | null {
  const parcelId = feature.attributes.Parcels_UPI?.trim();
  const year = feature.attributes.Annual_HomeConstruction_csv_Yea;

  if (parcelId === undefined || parcelId.length === 0) return null;
  if (year === null || !Number.isInteger(year)) return null;
  if (year < EARLIEST_YEAR || year > LATEST_YEAR) return null;

  return { parcel_identifier: parcelId, built_year: year };
}

/**
 * Collapse a parcel that appears more than once to its earliest construction year.
 *
 * A parcel carrying several living units is published as one row per unit, and those units can
 * differ in year. Taking the earliest gives the oldest roof on the parcel, which understates a
 * lead's urgency rather than overstating it — the safe direction to be wrong in when the output
 * drives an outreach decision.
 */
export function collapseToEarliestYear(rows: readonly ConstructionYear[]): ConstructionYear[] {
  const earliest = new Map<string, number>();

  for (const row of rows) {
    const seen = earliest.get(row.parcel_identifier);
    if (seen === undefined || row.built_year < seen) {
      earliest.set(row.parcel_identifier, row.built_year);
    }
  }

  return [...earliest].map(([parcel_identifier, built_year]) => ({
    parcel_identifier,
    built_year,
  }));
}

export interface ConstructionFetchResult {
  fetched: number;
  rows: ConstructionYear[];
  skipped: number;
}

/**
 * Pull every construction record.
 *
 * Accumulated rather than streamed, unlike the parcel pull: this layer is three orders of
 * magnitude smaller, and holding it lets duplicate UPIs be collapsed across page boundaries before
 * anything reaches the database.
 */
export async function fetchConstructionYears(
  maxRecords?: number,
): Promise<ConstructionFetchResult> {
  const collected: ConstructionYear[] = [];
  let fetched = 0;

  const pages = queryAllFeatures<ConstructionAttributes>(RESIDENTIAL_CONSTRUCTION.baseUrl, {
    outFields: CONSTRUCTION_FIELDS,
    returnGeometry: false,
    ...(maxRecords === undefined ? {} : { maxRecords }),
  });

  for await (const page of pages) {
    for (const feature of page) {
      fetched += 1;
      const row = transformConstructionYear(feature);
      if (row !== null) collected.push(row);
    }
  }

  const rows = collapseToEarliestYear(collected);
  return { fetched, rows, skipped: fetched - rows.length };
}
