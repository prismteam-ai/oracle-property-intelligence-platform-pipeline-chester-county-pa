import { ProvenanceTier, type BusinessRecord } from '@oracle/schema';

import { queryAllRows } from '../socrata';
import { BUSINESS_REGISTRATIONS } from './catalog';

/**
 * Registered businesses, from the Commonwealth's open data portal.
 *
 * The obvious route is the Department of State's own search at `file.dos.pa.gov`, and it is the
 * wrong one: it returns HTTP 403 to every non-browser client and its `robots.txt` names automated
 * agents explicitly. Filing business records under "no lawful automated feed" alongside the HICPA
 * registry would have been the easy call and it would have been false — the same agency publishes
 * the same registrations, attributed to the Department of State and licensed as a public domain
 * work, one unauthenticated request away on `data.pa.gov`.
 *
 * The shape needs work on arrival. The portal publishes one row per business-officer pair, so an
 * entity with four officers appears four times with its own fields repeated. `collapseToBusinesses`
 * folds those back into one record per filing number, keeping the officers as a list.
 */

/** The upstream row. Field names are the portal's, not ours. */
export interface RegisteredBusinessRow {
  business_name?: string;
  filing_number?: string;
  typeofbusinessregistration?: string;
  creationdate?: string;
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  zip?: string;
  shortcountyname?: string;
  party_type?: string;
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  georeferenced_latitude__longitude?: { type?: string; coordinates?: number[] };
}

const SELECT_FIELDS = [
  'business_name',
  'filing_number',
  'typeofbusinessregistration',
  'creationdate',
  'address_line1',
  'address_line2',
  'city',
  'state',
  'zip',
  'shortcountyname',
  'party_type',
  'first_name',
  'middle_name',
  'last_name',
  'georeferenced_latitude__longitude',
].join(',');

const trim = (value: string | undefined): string | null => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

/** `2019-04-01T00:00:00.000` → `2019-04-01`. Dates stay VARCHAR, as everywhere else. */
const toIsoDate = (value: string | undefined): string | null => {
  const trimmed = trim(value);
  return trimmed === null ? null : (trimmed.split('T')[0] ?? null);
};

const officerName = (row: RegisteredBusinessRow): string | null => {
  const parts = [trim(row.first_name), trim(row.middle_name), trim(row.last_name)].filter(
    (part): part is string => part !== null,
  );
  return parts.length === 0 ? null : parts.join(' ');
};

/** Street plus suite, when the filing carries one. */
const streetOf = (row: RegisteredBusinessRow): string | null => {
  const parts = [trim(row.address_line1), trim(row.address_line2)].filter(
    (part): part is string => part !== null,
  );
  return parts.length === 0 ? null : parts.join(' ');
};

/**
 * Fold the portal's officer rows into one record per registered entity.
 *
 * Accumulated rather than streamed, unlike every other source here. One filing's officers can
 * straddle a page boundary, so collapsing page by page would emit the same business twice with
 * half its officers each time — and `business_id` would stop being a key, which is what the
 * change diff and the publication gate both rest on.
 *
 * A row with no filing number is dropped rather than given a synthesised one. There is nothing to
 * join it to and nothing to deduplicate it against, and an entity that cannot be identified is
 * not an entity.
 */
export function collapseToBusinesses(
  rows: readonly RegisteredBusinessRow[],
  runId: string,
  fetchedAt: string,
): BusinessRecord[] {
  const byFiling = new Map<string, BusinessRecord>();
  const officersByFiling = new Map<string, Set<string>>();

  for (const row of rows) {
    const filingNumber = trim(row.filing_number);
    const name = trim(row.business_name);
    if (filingNumber === null || name === null) continue;

    const officer = officerName(row);
    if (officer !== null) {
      const officers = officersByFiling.get(filingNumber) ?? new Set<string>();
      officers.add(officer);
      officersByFiling.set(filingNumber, officers);
    }

    if (byFiling.has(filingNumber)) continue;

    const coordinates = row.georeferenced_latitude__longitude?.coordinates;
    const [longitude, latitude] = coordinates ?? [];

    byFiling.set(filingNumber, {
      business_id: filingNumber,
      business_name: name,
      filing_number: filingNumber,
      registration_type: trim(row.typeofbusinessregistration),
      registration_date: toIsoDate(row.creationdate),
      address_street: streetOf(row),
      address_city: trim(row.city),
      address_state: trim(row.state),
      address_zip: trim(row.zip),
      latitude: typeof latitude === 'number' ? latitude : null,
      longitude: typeof longitude === 'number' ? longitude : null,
      county_name: trim(row.shortcountyname) ?? BUSINESS_REGISTRATIONS.county,
      parcel_identifier: null,
      officer_names: null,
      officer_count: null,
      source_system: BUSINESS_REGISTRATIONS.system,
      provenance_tier: ProvenanceTier.Authoritative,
      source_url: BUSINESS_REGISTRATIONS.baseUrl,
      source_fetched_at: fetchedAt,
      ingest_run_id: runId,
    });
  }

  // Officers are attached last, once every page that mentions the filing has been seen. Sorted so
  // the same filing produces the same string on every run, which is what keeps a rerun over
  // unchanged data byte-identical and its CID stable.
  for (const [filingNumber, record] of byFiling) {
    const officers = [...(officersByFiling.get(filingNumber) ?? [])].sort();
    record.officer_names = officers.length === 0 ? null : officers.join('; ');
    record.officer_count = officers.length;
  }

  return [...byFiling.values()];
}

export interface BusinessFetchResult {
  /** Upstream rows read, before officers are folded together. */
  fetched: number;
  records: BusinessRecord[];
}

/** Every registered business the portal lists for a county. */
export async function fetchBusinesses(
  runId: string,
  county: string,
  maxRecords?: number,
): Promise<BusinessFetchResult> {
  const fetchedAt = new Date().toISOString();
  const rows: RegisteredBusinessRow[] = [];

  for await (const page of queryAllRows<RegisteredBusinessRow>(BUSINESS_REGISTRATIONS.baseUrl, {
    select: SELECT_FIELDS,
    where: `shortcountyname='${county.replaceAll("'", "''")}'`,
    ...(maxRecords === undefined ? {} : { maxRecords }),
  })) {
    rows.push(...page);
  }

  return { fetched: rows.length, records: collapseToBusinesses(rows, runId, fetchedAt) };
}
