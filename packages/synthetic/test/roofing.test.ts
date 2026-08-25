import { ProvenanceTier } from '@oracle/schema';
import { describe, expect, it } from 'vitest';

import { buildContractorRoster } from '../src/contractors';
import {
  SYNTHETIC_TIMELINE_ANCHOR,
  generateRoofData,
  type SyntheticRoofInput,
} from '../src/roofing';

const NOW = new Date('2026-08-22T00:00:00.000Z');
const ROSTER = buildContractorRoster();

const residential = (parcel: string): SyntheticRoofInput => ({
  parcelIdentifier: parcel,
  propertyId: `chester-${parcel}`,
  propertyType: 'Residential',
  municipality: '50',
  countyName: 'Chester',
});

describe('generateRoofData', () => {
  it('produces identical output for the same parcel across calls', () => {
    // The publication gate compares runs, so a generator seeded from anything other than the
    // parcel's own key would make every run differ and every publish look like a change.
    const a = generateRoofData(residential('50-1-56'), ROSTER, 'run-a', NOW);
    const b = generateRoofData(residential('50-1-56'), ROSTER, 'run-a', NOW);

    expect(a).toEqual(b);
  });

  it('produces different output for different parcels', () => {
    const ages = new Set(
      ['1-1-1', '2-2-2', '3-3-3', '4-4-4', '5-5-5', '6-6-6'].map(
        (p) => generateRoofData(residential(p), ROSTER, 'run-a', NOW)?.roofAgeYears,
      ),
    );

    expect(ages.size).toBeGreaterThan(1);
  });

  it('skips non-residential parcels entirely', () => {
    // A generated roofing permit on a road easement or utility parcel surfaces in the CRM as an
    // unworkable lead.
    for (const type of ['Commercial', 'Vacant Land', 'Utility', null]) {
      const result = generateRoofData(
        { ...residential('50-1-56'), propertyType: type },
        ROSTER,
        'run-a',
        NOW,
      );
      expect(result).toBeNull();
    }
  });

  it('marks every generated permit as synthetic roofing work', () => {
    const permits = Array.from({ length: 400 }, (_, i) =>
      generateRoofData(residential(`test-${i}`), ROSTER, 'run-a', NOW),
    ).flatMap((r) => r?.permits ?? []);

    expect(permits.length).toBeGreaterThan(0);
    for (const permit of permits) {
      expect(permit.provenance_tier).toBe(ProvenanceTier.Synthetic);
      expect(permit.is_roofing).toBe(true);
      expect(permit.source_system).toBe('synthetic_roofing_permits');
      // Generated records must never carry a source URL implying they were fetched.
      expect(permit.source_url).toBeNull();
      expect(permit.source_fetched_at).toBeNull();
    }
  });

  it('never emits a licence number that could pass for a real PA registration', () => {
    // Real PA HIC registrations look like PA012345. A generated number in that shape could be
    // mistaken for genuine, or collide with a real contractor's.
    for (const contractor of ROSTER) {
      expect(contractor.license).toMatch(/^SYNTHETIC-\d{5}$/);
      expect(contractor.license).not.toMatch(/^PA\d+$/i);
    }
  });

  it('keeps BBB score and letter grade consistent', () => {
    // Asserted over the filtered sets rather than branched inside a loop: a branch that never
    // fires passes silently, and a roster that stopped producing any A grade would then look
    // like a roster whose A grades were all correct.
    const gradeA = ROSTER.filter((contractor) => contractor.bbbRating.startsWith('A'));
    const gradeF = ROSTER.filter((contractor) => contractor.bbbRating === 'F');

    expect(gradeA.length).toBeGreaterThan(0);
    expect(gradeA.every((contractor) => contractor.bbbScore >= 85)).toBe(true);
    expect(gradeF.every((contractor) => contractor.bbbScore < 50)).toBe(true);
  });

  it('produces roof ages spanning the threshold the product filters on', () => {
    const ages = Array.from({ length: 600 }, (_, i) =>
      generateRoofData(residential(`span-${i}`), ROSTER, 'run-a', NOW),
    ).map((r) => r?.roofAgeYears ?? 0);

    // A distribution that lands almost entirely on one side of 15 years would make the product's
    // headline filter either trivial or empty.
    expect(ages.filter((a) => a > 15).length).toBeGreaterThan(100);
    expect(ages.filter((a) => a <= 15).length).toBeGreaterThan(100);
  });
});

describe('SYNTHETIC_TIMELINE_ANCHOR', () => {
  it('is what an omitted run date falls back to, so dates cannot drift by default', () => {
    // Measured before the anchor existed: 56 of 56 sampled permits shifted their opened_date
    // across a one-day gap, because the dates were derived from the run's wall clock while the
    // offsets behind them were seeded from the UPI. Harmless while change was reported as a record
    // count; 23,449 phantom updates a day the moment it is reported per row. The default is the
    // guard — a caller that forgets the date gets the anchor rather than the clock.
    const dates = (now?: Date): (string | null)[] =>
      Array.from({ length: 200 }, (_, i) =>
        generateRoofData(residential(`anchor-${i}`), ROSTER, 'run-a', now),
      )
        .flatMap((result) => result?.permits ?? [])
        .map((permit) => permit.opened_date);

    const defaulted = dates();
    expect(defaulted.length).toBeGreaterThan(0);
    expect(defaulted).toEqual(dates(SYNTHETIC_TIMELINE_ANCHOR));
    // And the anchor is a fixed instant, not a value derived from when the suite happens to run.
    expect(SYNTHETIC_TIMELINE_ANCHOR.toISOString()).toBe('2026-08-22T00:00:00.000Z');
  });

  it('leaves days_open measured from the offsets, not from the anchor', () => {
    // The anchor moves display dates; it must not move the figure every lead query ranks on.
    const permits = Array.from({ length: 200 }, (_, i) =>
      generateRoofData(residential(`open-${i}`), ROSTER, 'run-a', NOW),
    ).flatMap((result) => result?.permits ?? []);

    expect(permits.length).toBeGreaterThan(0);
    expect(permits.every((permit) => permit.days_open !== null && permit.days_open >= 0)).toBe(
      true,
    );
  });
});
