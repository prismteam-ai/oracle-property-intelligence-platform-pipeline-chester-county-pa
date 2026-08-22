import type { PermitRecord } from '@oracle/schema';
import { ProvenanceTier, isOpenStatus } from '@oracle/schema';

import { queryAllFeatures, type ArcGisFeature } from '../arcgis';
import { SEWAGE_PERMITS, WELL_PERMITS, type SourceDefinition } from './catalog';

/**
 * Chester County's two Tyler EnerGov permit layers.
 *
 * These are Health Department permits — wells and septic — not construction. They are ingested
 * because they are the only genuinely parcel-linked permit records the county publishes, and they
 * carry real applicant names and real open/close dates. That makes them the authoritative proof
 * that the permit data model, the UPI join and the open-duration logic all work against real
 * data, independent of any generated roofing record.
 *
 * The two layers are near-identical but not identical: the application-date column is `AppDate`
 * on wells and `App_Date` on sewage. Reading the wrong one silently produces a null column and a
 * permit that appears to have never been applied for, so the difference is configuration here
 * rather than a shared assumption.
 */
interface EnerGovLayerConfig {
  source: SourceDefinition;
  applicationDateField: 'AppDate' | 'App_Date';
  /** Column describing the nature of the work, used for `description`. */
  workDetailField: string;
}

export const ENERGOV_LAYERS: EnerGovLayerConfig[] = [
  { source: WELL_PERMITS, applicationDateField: 'AppDate', workDetailField: 'Well_Use_' },
  { source: SEWAGE_PERMITS, applicationDateField: 'App_Date', workDetailField: 'System_Class' },
];

type EnerGovAttributes = Record<string, string | number | null>;

const trim = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned.length === 0 ? null : cleaned;
};

const toIsoDate = (value: unknown): string | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

const MS_PER_DAY = 86_400_000;

/**
 * Days a permit has been open.
 *
 * Closed permits measure open-to-close; still-open permits measure open-to-today, which is what
 * makes "permits that have remained open for many years" a live, answerable question rather than
 * a historical one. Returns null when there is no opening date to measure from — an unknown
 * duration must not be reported as zero.
 */
export function computeDaysOpen(
  openedDate: string | null,
  closeDate: string | null,
  now: Date,
): number | null {
  if (openedDate === null) return null;

  const opened = Date.parse(openedDate);
  if (Number.isNaN(opened)) return null;

  const end = closeDate === null ? now.getTime() : Date.parse(closeDate);
  if (Number.isNaN(end)) return null;

  const days = Math.floor((end - opened) / MS_PER_DAY);
  return days < 0 ? null : days;
}

function transformPermit(
  feature: ArcGisFeature<EnerGovAttributes>,
  config: EnerGovLayerConfig,
  runId: string,
  fetchedAt: string,
  now: Date,
): PermitRecord | null {
  const a = feature.attributes;
  const permitId = trim(a['Permit_ID']);
  if (permitId === null) return null;

  const parcelId = trim(a['UPI']);
  const status = trim(a['Permit_Status']);
  const openedDate = toIsoDate(a[config.applicationDateField]) ?? toIsoDate(a['Issued_Date']);
  // EnerGov has no explicit close column; approval is the terminal event for these permit types.
  const approvedDate = toIsoDate(a['Approved_Date']);
  const stillOpen = isOpenStatus(status) && approvedDate === null;
  const closeDate = stillOpen ? null : approvedDate;

  return {
    property_improvement_id: `${config.source.system}-${permitId}`,
    property_id: parcelId === null ? null : `chester-${parcelId}`,
    parcel_identifier: parcelId,
    permit_number: permitId,
    improvement_type: trim(a['Work_Class']),
    improvement_status: status,
    improvement_action: trim(a['Status']),
    permit_issue_date: toIsoDate(a['Issued_Date']),
    application_received_date: toIsoDate(a[config.applicationDateField]),
    final_inspection_date: null,
    permit_close_date: closeDate,
    completion_date: approvedDate,
    expiration_date: null,
    opened_date: openedDate,
    source_system: config.source.system,
    county_name: config.source.county,
    project_description: trim(a['Work_Class']),
    description: trim(a[config.workDetailField]),
    estimated_job_value: null,
    fee: null,

    municipality: trim(a['Municipality']),
    is_roofing: false,
    days_open: computeDaysOpen(openedDate, closeDate, now),
    // The applicant on a well or septic permit is the licensed installer — a real contractor
    // identity, obtained lawfully, unlike the state registry which blocks automated access.
    contractor_name: trim(a['Applicant1']) ?? trim(a['Applicant2']),
    contractor_license: null,
    contractor_bbb_rating: null,
    contractor_bbb_score: null,
    provenance_tier: ProvenanceTier.Authoritative,
    source_url: config.source.baseUrl,
    source_fetched_at: fetchedAt,
    ingest_run_id: runId,
  };
}

const PERMIT_FIELDS_COMMON = [
  'OBJECTID',
  'Status',
  'Permit_Status',
  'Work_Class',
  'Permit_ID',
  'UPI',
  'Issued_Date',
  'Approved_Date',
  'Municipality',
  'Site_Address',
  'Applicant1',
  'Applicant2',
];

export interface PermitFetchResult {
  sourceSystem: string;
  fetched: number;
  transformed: number;
  skippedMissingPermitId: number;
  unmatchedToParcel: number;
}

/** Pull one EnerGov layer, transforming each page as it arrives. */
export async function fetchEnerGovPermits(
  config: EnerGovLayerConfig,
  runId: string,
  onPage: (records: PermitRecord[]) => Promise<void>,
  maxRecords?: number,
): Promise<PermitFetchResult> {
  const fetchedAt = new Date().toISOString();
  const now = new Date();
  const result: PermitFetchResult = {
    sourceSystem: config.source.system,
    fetched: 0,
    transformed: 0,
    skippedMissingPermitId: 0,
    unmatchedToParcel: 0,
  };

  const outFields = [
    ...PERMIT_FIELDS_COMMON,
    config.applicationDateField,
    config.workDetailField,
  ].join(',');

  const pages = queryAllFeatures<EnerGovAttributes>(config.source.baseUrl, {
    outFields,
    returnGeometry: false,
    ...(maxRecords === undefined ? {} : { maxRecords }),
  });

  for await (const page of pages) {
    const transformed: PermitRecord[] = [];

    for (const feature of page) {
      result.fetched += 1;
      const record = transformPermit(feature, config, runId, fetchedAt, now);
      if (record === null) {
        result.skippedMissingPermitId += 1;
        continue;
      }
      if (record.parcel_identifier === null) result.unmatchedToParcel += 1;
      transformed.push(record);
    }

    result.transformed += transformed.length;
    await onPage(transformed);
  }

  return result;
}
