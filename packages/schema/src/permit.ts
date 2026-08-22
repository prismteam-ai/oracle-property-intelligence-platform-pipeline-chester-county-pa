import { z } from 'zod';

import { provenanceTierSchema } from './provenance';

const nullableString = z.string().nullable();
const nullableNumber = z.number().nullable();

/**
 * The 20 columns of the Elephant permit query table, in published order.
 *
 * Read off the live santa-clara permit table with DuckDB `DESCRIBE`. Note Elephant's term of art:
 * a permit is a **"property improvement"** — the lexicon class is `property_improvement` and the
 * data group is `"Property Improvement"`. We keep their vocabulary rather than renaming to
 * "permit", so the published table drops into `PERMIT_QUERY_TABLE_MAP` unchanged.
 *
 * `property_id` and `parcel_identifier` are nullable by design upstream: permits harvested from
 * portal sources frequently never match an appraisal record. We preserve that semantic instead of
 * dropping unmatched rows, because an unmatched permit is still a real permit.
 */
export const elephantPermitColumns = [
  'property_improvement_id',
  'property_id',
  'parcel_identifier',
  'permit_number',
  'improvement_type',
  'improvement_status',
  'improvement_action',
  'permit_issue_date',
  'application_received_date',
  'final_inspection_date',
  'permit_close_date',
  'completion_date',
  'expiration_date',
  'opened_date',
  'source_system',
  'county_name',
  'project_description',
  'description',
  'estimated_job_value',
  'fee',
] as const;

export type ElephantPermitColumn = (typeof elephantPermitColumns)[number];

/** Columns this pipeline adds beyond the Elephant 20. Superset, never a mutation. */
export const chesterPermitExtensionColumns = [
  'municipality',
  'is_roofing',
  'days_open',
  'contractor_name',
  'contractor_license',
  'contractor_bbb_rating',
  'contractor_bbb_score',
  'provenance_tier',
  'source_url',
  'source_fetched_at',
  'ingest_run_id',
] as const;

export type ChesterPermitExtensionColumn = (typeof chesterPermitExtensionColumns)[number];

export const permitRecordSchema = z.object({
  // --- Elephant permit query-table columns ---
  property_improvement_id: z.string().min(1),
  property_id: nullableString,
  parcel_identifier: nullableString,
  permit_number: nullableString,
  improvement_type: nullableString,
  improvement_status: nullableString,
  improvement_action: nullableString,
  permit_issue_date: nullableString,
  application_received_date: nullableString,
  final_inspection_date: nullableString,
  permit_close_date: nullableString,
  completion_date: nullableString,
  expiration_date: nullableString,
  opened_date: nullableString,
  source_system: z.string().min(1),
  county_name: z.string().min(1),
  project_description: nullableString,
  description: nullableString,
  estimated_job_value: nullableNumber,
  fee: nullableNumber,

  // --- Chester extensions ---
  municipality: nullableString,
  /** Whether this improvement is roofing work. Drives the CRM's core lead filter. */
  is_roofing: z.boolean(),
  /**
   * Days between opening and closing, or between opening and today if still open.
   * Derived from two real dates whenever both exist — this is what makes "permits that have
   * remained open for many years" answerable.
   */
  days_open: z.number().int().nullable(),
  contractor_name: nullableString,
  contractor_license: nullableString,
  contractor_bbb_rating: nullableString,
  contractor_bbb_score: nullableNumber,
  provenance_tier: provenanceTierSchema,
  source_url: nullableString,
  source_fetched_at: nullableString,
  ingest_run_id: z.string().min(1),
});

export type PermitRecord = z.infer<typeof permitRecordSchema>;

export const allPermitColumns = [
  ...elephantPermitColumns,
  ...chesterPermitExtensionColumns,
] as const;

/**
 * Terminal statuses — the permit is finished, one way or another.
 *
 * Defined as a closed-list of *endings* rather than a list of open states, because permitting
 * systems invent new in-flight statuses freely but rarely invent new ways to finish. An unknown
 * status therefore reads as open, which is the safe direction: a stale lead wastes a phone call,
 * a missed one wastes the opportunity.
 */
export const TERMINAL_PERMIT_STATUSES = [
  'approved',
  'closed',
  'completed',
  'complete',
  'finaled',
  'final',
  'expired',
  'denied',
  'rejected',
  'void',
  'voided',
  'cancelled',
  'canceled',
  'withdrawn',
  'abandoned',
] as const;

/**
 * Whether a permit is still open.
 *
 * Chester County prefixes every status with its issuing department — `HD - Issued`,
 * `HD - Approved` — so exact-match comparison silently classifies every permit in the county as
 * closed. We compare against the segment after the last separator instead.
 */
export function isOpenStatus(status: string | null): boolean {
  if (status === null) return false;

  const trimmed = status.trim().toLowerCase();
  if (trimmed.length === 0) return false;

  // Drop a leading department qualifier such as "hd - " or "bldg: ".
  const segments = trimmed.split(/\s*[-:|]\s*/);
  const meaningful = segments[segments.length - 1]?.trim() ?? trimmed;

  return !TERMINAL_PERMIT_STATUSES.some((terminal) => meaningful === terminal);
}
