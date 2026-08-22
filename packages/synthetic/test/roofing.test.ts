import { ProvenanceTier } from '@oracle/schema';
import { describe, expect, it } from 'vitest';

import { buildContractorRoster } from '../src/contractors';
import { generateRoofData, type SyntheticRoofInput } from '../src/roofing';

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
    for (const contractor of ROSTER) {
      if (contractor.bbbRating.startsWith('A')) {
        expect(contractor.bbbScore).toBeGreaterThanOrEqual(85);
      }
      if (contractor.bbbRating === 'F') {
        expect(contractor.bbbScore).toBeLessThan(50);
      }
    }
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
