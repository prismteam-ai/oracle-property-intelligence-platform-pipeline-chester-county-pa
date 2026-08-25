import { allBusinessColumns } from './business';
import { allPermitColumns } from './permit';
import { allPropertyColumns } from './property';

/**
 * The columns that carry facts, as opposed to the columns that record the fetch.
 *
 * Two runs over unchanged upstream data produce rows that differ in `ingest_run_id` and
 * `source_fetched_at` and in nothing else. Any comparison that treats those as content — a change
 * diff, a duplicate reconciler — concludes that all 193,229 parcels changed on every run, which is
 * both wrong and useless. Excluding them is what makes "did this record actually change?" a
 * question with an answer.
 *
 * Derived from the published column arrays rather than listed by hand, so a column added to either
 * table is compared from the day it lands. The exclusion list is the only thing stated here, and it
 * is short on purpose: a column belongs on it only if it changes on every run *by construction*.
 *
 * `request_identifier` earned its place on the first real diff, which reported all 193,229 parcels
 * as changed. It carries the county's ArcGIS `OBJECTID`, and the county rebuilds the parcel layer
 * wholesale on each publish: the identifiers observed on 22 August spanned 120,597,121–120,791,915
 * and those three days later spanned 120,791,916–120,986,713, two blocks that do not overlap at
 * all. It identifies a row in the county's export, not a fact about the parcel, so hashing it
 * reported the entire county as edited every time the county pressed publish — and buried the 990
 * parcels whose permit count genuinely moved.
 */
export const VOLATILE_COLUMNS = [
  'ingest_run_id',
  'source_fetched_at',
  'request_identifier',
] as const;

export type VolatileColumn = (typeof VOLATILE_COLUMNS)[number];

const isVolatile = (column: string): boolean =>
  (VOLATILE_COLUMNS as readonly string[]).includes(column);

/** The property columns whose values mean something changed upstream. */
export const propertyContentColumns: readonly string[] = allPropertyColumns.filter(
  (column) => !isVolatile(column),
);

/** The permit columns whose values mean something changed upstream. */
export const permitContentColumns: readonly string[] = allPermitColumns.filter(
  (column) => !isVolatile(column),
);

/** The business columns whose values mean something changed upstream. */
export const businessContentColumns: readonly string[] = allBusinessColumns.filter(
  (column) => !isVolatile(column),
);
