import type { PermitRecord } from '@oracle/schema';
import { ProvenanceTier } from '@oracle/schema';

import { contractorFor, type SyntheticContractor } from './contractors';
import { createRng, intBetween, weightedPick } from './rng';

/**
 * Generated roof age and roofing permits.
 *
 * Chester County issues no building permits — Pennsylvania delegates that to its 73 municipalities
 * — and West Chester Borough disallows automated access to its permit portal. The assessment roll
 * carries no year-built column either. So the two signals the roofing story is built on have no
 * lawful county-wide feed, and this module generates them for the parcels nothing else reaches.
 *
 * It runs last, and only over parcels with no authoritative basis: the 7,102 covered by the
 * Planning Commission construction layer keep their real year built and are never touched here.
 *
 * A deliberate constraint governs everything in this module: **`built_year` is never populated.**
 * Writing a generated value into a column consumers read as assessor-sourced would be
 * indistinguishable from a lie, so a parcel either has the county's year or none at all. Instead
 * only `roof_age_years` is generated, always accompanied by `roof_age_basis: 'synthetic'` — one
 * column, one meaning, impossible to misread. A consumer wanting strictly sourced data filters on
 * `roof_age_basis <> 'synthetic'` and gets exactly that.
 */

export const SYNTHETIC_ROOFING_SOURCE = 'synthetic_roofing_permits';

/**
 * Roof-age distribution.
 *
 * Weighted toward the 10–25 year band where asphalt shingle roofs actually fail, so the product's
 * 15-year threshold selects a meaningful subset rather than almost everything or almost nothing.
 */
type AgeBand = readonly [readonly [number, number], number];

const ROOF_AGE_BANDS: readonly AgeBand[] = [
  [[0, 5], 12],
  [[6, 10], 16],
  [[11, 15], 20],
  [[16, 20], 21],
  [[21, 25], 15],
  [[26, 35], 11],
  [[36, 50], 5],
];

const ROOFING_WORK_TYPES = [
  'Roof Replacement',
  'Re-Roof — Asphalt Shingle',
  'Roof Repair',
  'Roof Replacement — Storm Damage',
  'Roof Structure Repair',
  'Re-Roof — Metal',
] as const;

/** Share of residential parcels that carry at least one roofing permit. */
const PERMIT_RATE = 0.14;

/** Share of those permits still open — the population the CRM's core lead view targets. */
const OPEN_RATE = 0.22;

/** Of the open ones, the share open for more than five years. */
const LONG_OPEN_RATE = 0.35;

export interface SyntheticRoofInput {
  parcelIdentifier: string;
  propertyId: string;
  propertyType: string | null;
  municipality: string | null;
  countyName: string;
}

export interface SyntheticRoofResult {
  parcelIdentifier: string;
  roofAgeYears: number;
  permits: PermitRecord[];
}

const MS_PER_DAY = 86_400_000;

const isoDaysAgo = (now: Date, days: number): string =>
  new Date(now.getTime() - days * MS_PER_DAY).toISOString().slice(0, 10);

/**
 * Generate roof age and any roofing permits for one parcel.
 *
 * Seeded from the parcel's own UPI, so a parcel keeps the same roof age across every run without
 * the pipeline persisting anything.
 */
export function generateRoofData(
  input: SyntheticRoofInput,
  roster: readonly SyntheticContractor[],
  runId: string,
  now: Date,
): SyntheticRoofResult | null {
  // Only residential stock. A generated roofing permit on a road easement or a utility parcel is
  // noise that would surface in the CRM as an unworkable lead.
  if (input.propertyType !== 'Residential') return null;

  const rng = createRng(`roof-${input.parcelIdentifier}`);
  const band = weightedPick(rng, ROOF_AGE_BANDS);
  const roofAgeYears = intBetween(rng, band[0], band[1]);

  const permits: PermitRecord[] = [];

  if (rng() < PERMIT_RATE) {
    const permitKey = `${input.parcelIdentifier}-roof-0`;
    const contractor = contractorFor(roster, permitKey);
    const isOpen = rng() < OPEN_RATE;

    // An open permit's age is what makes it interesting: a permit pulled last month is routine,
    // one pulled nine years ago and never closed is a stalled job and a live opportunity.
    const openedDaysAgo = isOpen
      ? rng() < LONG_OPEN_RATE
        ? intBetween(rng, 1826, 4200)
        : intBetween(rng, 30, 1825)
      : intBetween(rng, 30, roofAgeYears * 365 + 400);

    const openedDate = isoDaysAgo(now, openedDaysAgo);
    const closedDaysAgo = isOpen ? null : Math.max(0, openedDaysAgo - intBetween(rng, 7, 180));
    const closeDate = closedDaysAgo === null ? null : isoDaysAgo(now, closedDaysAgo);

    permits.push({
      property_improvement_id: `${SYNTHETIC_ROOFING_SOURCE}-${permitKey}`,
      property_id: input.propertyId,
      parcel_identifier: input.parcelIdentifier,
      permit_number: `SYN-R-${String(intBetween(rng, 100000, 999999))}`,
      improvement_type: weightedPick(
        rng,
        ROOFING_WORK_TYPES.map((t) => [t, 1] as const),
      ),
      improvement_status: isOpen ? 'Issued' : 'Completed',
      improvement_action: isOpen ? 'Open' : 'Closed',
      permit_issue_date: openedDate,
      application_received_date: openedDate,
      final_inspection_date: closeDate,
      permit_close_date: closeDate,
      completion_date: closeDate,
      expiration_date: null,
      opened_date: openedDate,
      source_system: SYNTHETIC_ROOFING_SOURCE,
      county_name: input.countyName,
      project_description: 'Residential roofing work',
      description: null,
      estimated_job_value: intBetween(rng, 6000, 42000),
      fee: intBetween(rng, 90, 650),

      municipality: input.municipality,
      is_roofing: true,
      days_open: openedDaysAgo - (closedDaysAgo ?? 0),
      contractor_name: contractor.name,
      contractor_license: contractor.license,
      contractor_bbb_rating: contractor.bbbRating,
      contractor_bbb_score: contractor.bbbScore,
      provenance_tier: ProvenanceTier.Synthetic,
      source_url: null,
      source_fetched_at: null,
      ingest_run_id: runId,
    });
  }

  return { parcelIdentifier: input.parcelIdentifier, roofAgeYears, permits };
}
