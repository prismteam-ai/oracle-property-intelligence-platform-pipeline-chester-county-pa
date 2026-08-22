import { createRng, intBetween, pick, weightedPick } from './rng';

/**
 * A generated roofing-contractor roster.
 *
 * Chester County publishes no obtainable contractor registry — the PA Attorney General's HICPA
 * search sits behind a WAF that rejects every non-browser client, and BBB's API is partner-gated
 * with terms that forbid automated collection. Both are documented in `docs/source-constraints.md`.
 *
 * Two deliberate safeguards, because a plausible-looking fake is worse than an obvious one:
 *
 * 1. **Licence numbers are prefixed `SYNTHETIC-`.** Real PA HIC registrations look like `PA012345`.
 *    A generated number in that format could be mistaken for a genuine registration, or worse,
 *    collide with a real contractor's. The prefix makes that impossible.
 * 2. **Names are built from Chester County place names plus generic trade words.** They read as
 *    plausible without impersonating any specific business, and every row carries
 *    `provenance_tier: 'synthetic'` so no consumer can mistake one for a real firm.
 */

const PLACE_NAMES = [
  'Brandywine',
  'Valley Forge',
  'Chester Springs',
  'Kennett',
  'Oxford',
  'Coatesville',
  'Phoenixville',
  'Downingtown',
  'Malvern',
  'Honeybrook',
  'Parkesburg',
  'Avondale',
  'Elverson',
  'Spring City',
  'Tredyffrin',
  'Willistown',
  'Uwchlan',
  'Charlestown',
] as const;

const QUALIFIERS = [
  'Ridge',
  'Summit',
  'Crest',
  'Heritage',
  'Keystone',
  'Pioneer',
  'Legacy',
] as const;

const TRADE_SUFFIXES = [
  'Roofing',
  'Roofing & Siding',
  'Exteriors',
  'Roofing Contractors',
  'Roof Systems',
] as const;

const ENTITY_SUFFIXES = ['LLC', 'Inc.', 'Co.', ''] as const;

/**
 * BBB grades, weighted toward the upper half.
 * Accredited trades skew high in reality; a flat distribution would make the sample obviously
 * artificial the moment anyone sorted by rating.
 */
const BBB_GRADES = [
  ['A+', 26],
  ['A', 22],
  ['A-', 14],
  ['B+', 10],
  ['B', 8],
  ['B-', 6],
  ['C+', 5],
  ['C', 4],
  ['D', 3],
  ['F', 2],
] as const;

/** Numeric score bands matching each grade, so score and rating never disagree. */
const GRADE_SCORE_RANGE: Record<string, readonly [number, number]> = {
  'A+': [95, 100],
  A: [90, 94],
  'A-': [85, 89],
  'B+': [80, 84],
  B: [75, 79],
  'B-': [70, 74],
  'C+': [65, 69],
  C: [60, 64],
  D: [50, 59],
  F: [0, 49],
};

export interface SyntheticContractor {
  name: string;
  /** Always `SYNTHETIC-#####`. Never a plausible PA HIC registration number. */
  license: string;
  bbbRating: string;
  bbbScore: number;
}

export const SYNTHETIC_CONTRACTOR_SOURCE = 'synthetic_contractor_roster';

const ROSTER_SIZE = 140;

/**
 * Build the roster once per run.
 *
 * Fixed seed, so the same roster appears on every run and a contractor's rating never silently
 * changes between ingestions.
 */
export function buildContractorRoster(size: number = ROSTER_SIZE): SyntheticContractor[] {
  const roster: SyntheticContractor[] = [];
  const seen = new Set<string>();

  for (let i = 0; roster.length < size && i < size * 20; i += 1) {
    const rng = createRng(`chester-contractor-${i}`);

    const usesQualifier = rng() < 0.35;
    const stem = usesQualifier
      ? `${pick(rng, PLACE_NAMES)} ${pick(rng, QUALIFIERS)}`
      : pick(rng, PLACE_NAMES);
    const entity = pick(rng, ENTITY_SUFFIXES);
    const name = `${stem} ${pick(rng, TRADE_SUFFIXES)}${entity === '' ? '' : ` ${entity}`}`;

    if (seen.has(name)) continue;
    seen.add(name);

    const grade = weightedPick(rng, BBB_GRADES);
    const [low, high] = GRADE_SCORE_RANGE[grade] ?? [0, 100];

    roster.push({
      name,
      license: `SYNTHETIC-${String(intBetween(rng, 10000, 99999))}`,
      bbbRating: grade,
      bbbScore: intBetween(rng, low, high),
    });
  }

  return roster;
}

/** Deterministically assign a contractor to a permit. */
export function contractorFor(
  roster: readonly SyntheticContractor[],
  permitKey: string,
): SyntheticContractor {
  return pick(createRng(`assign-${permitKey}`), roster);
}
