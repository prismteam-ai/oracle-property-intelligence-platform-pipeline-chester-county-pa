import { z } from 'zod';

/**
 * How much a given value can be trusted.
 *
 * Four of this story's requested signals — roof age, roofing permits, contractor identity and BBB
 * rating — have no lawful public feed for Chester County (see `docs/source-constraints.md`).
 * Rather than quietly omitting them or silently inventing them, every value in the dataset
 * declares which tier it came from, and the UI renders that distinction. A consumer can always
 * filter to `authoritative` alone and get a strictly source-backed answer.
 */
export const ProvenanceTier = {
  /** Fetched verbatim from an official public source, with the request recorded. */
  Authoritative: 'authoritative',
  /** Computed from authoritative fields (e.g. permit open duration from two real dates). */
  Derived: 'derived',
  /** Generated. No lawful public source exists for this field. Never source-backed. */
  Synthetic: 'synthetic',
} as const;

export const provenanceTierSchema = z.enum([
  ProvenanceTier.Authoritative,
  ProvenanceTier.Derived,
  ProvenanceTier.Synthetic,
]);

export type ProvenanceTierValue = z.infer<typeof provenanceTierSchema>;

/**
 * The evidence trail for one fetched record, preserved so any row can be traced back to the exact
 * HTTP request that produced it. Satisfies "Preserve source provenance for uploaded records".
 */
export const sourceProvenanceSchema = z.object({
  /** Stable identifier for the upstream system, e.g. `chesco-arcgis-parcels`. */
  sourceSystem: z.string().min(1),
  /** Human-readable name for display, e.g. "Chester County GIS — Parcels". */
  sourceLabel: z.string().min(1),
  /** The exact URL the record was retrieved from. */
  sourceUrl: z.url(),
  /** When this record was collected. ISO 8601, UTC. */
  fetchedAt: z.iso.datetime(),
  /** Which county the record actually describes — primary or documented fallback. */
  countyName: z.string().min(1),
  tier: provenanceTierSchema,
});

export type SourceProvenance = z.infer<typeof sourceProvenanceSchema>;

/** Why a property's roof age is believed to be what it is. Never silently assumed. */
export const RoofAgeBasis = {
  /** Assessor-published year built. Chester County's assessment roll carries no such column. */
  BuiltYear: 'built_year',
  /** Most recent roofing permit completion date. */
  LastRoofPermit: 'last_roof_permit',
  /**
   * County Planning Commission residential-construction year, matched to 7,102 parcels.
   * The year is authoritative; treating it as the roof's age is our inference, which is why it is
   * a proxy rather than `built_year`.
   */
  ConstructionYearProxy: 'construction_year_proxy',
  /** Generated because no public basis exists for this parcel. */
  Synthetic: 'synthetic',
  /** No basis at all — roof age is genuinely unknown for this parcel. */
  Unknown: 'unknown',
} as const;

export const roofAgeBasisSchema = z.enum([
  RoofAgeBasis.BuiltYear,
  RoofAgeBasis.LastRoofPermit,
  RoofAgeBasis.ConstructionYearProxy,
  RoofAgeBasis.Synthetic,
  RoofAgeBasis.Unknown,
]);

export type RoofAgeBasisValue = z.infer<typeof roofAgeBasisSchema>;
