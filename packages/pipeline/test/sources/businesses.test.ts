import { describe, expect, it } from 'vitest';

import { collapseToBusinesses, type RegisteredBusinessRow } from '../../src/sources/businesses';

/**
 * Folding the Department of State's officer rows back into businesses.
 *
 * The portal publishes a row per business-officer pair, so the shape arriving here is not the
 * shape anything downstream wants. Getting this wrong is expensive and quiet: every count in the
 * UI would overstate the businesses in the county by about seventy percent, and `business_id`
 * would stop being a key — which the change diff and the publication gate both rest on.
 */

const NOW = '2026-08-25T00:00:00.000Z';

const row = (overrides: Partial<RegisteredBusinessRow> = {}): RegisteredBusinessRow => ({
  business_name: 'Omni Cable, Llc',
  filing_number: '0000680241',
  typeofbusinessregistration: 'Foreign Limited Liability Company',
  creationdate: '1978-12-01T00:00:00.000',
  address_line1: '2 Hagerty Blvd',
  city: 'West Chester',
  state: 'PA',
  zip: '19382',
  shortcountyname: 'Chester',
  ...overrides,
});

describe('collapseToBusinesses', () => {
  it('returns one record per filing, whatever the officer count', () => {
    // Observed upstream: 172,195 Chester rows carrying 102,336 distinct filing numbers. Loading
    // the raw shape would report the county as having seventy percent more businesses than it has.
    const records = collapseToBusinesses(
      [
        row({ first_name: 'John', last_name: 'Cassidy', party_type: 'Treasurer' }),
        row({ first_name: 'John', last_name: 'Cassidy', party_type: 'Governor' }),
        row({ first_name: 'Christopher', last_name: 'Breslin', party_type: 'Governor' }),
      ],
      'run-a',
      NOW,
    );

    expect(records).toHaveLength(1);
    expect(records[0]?.business_id).toBe('0000680241');
    expect(records[0]?.officer_count).toBe(2);
  });

  it('sorts officer names, so a rerun over unchanged data is byte-identical', () => {
    // The upstream row order is not guaranteed across requests. An unsorted join would produce a
    // different string for the same filing on a later run and churn the published CID for nothing.
    const forwards = collapseToBusinesses(
      [
        row({ first_name: 'John', last_name: 'Cassidy' }),
        row({ first_name: 'Christopher', last_name: 'Breslin' }),
      ],
      'run-a',
      NOW,
    );
    const backwards = collapseToBusinesses(
      [
        row({ first_name: 'Christopher', last_name: 'Breslin' }),
        row({ first_name: 'John', last_name: 'Cassidy' }),
      ],
      'run-a',
      NOW,
    );

    expect(forwards[0]?.officer_names).toBe('Christopher Breslin; John Cassidy');
    expect(backwards[0]?.officer_names).toBe(forwards[0]?.officer_names);
  });

  it('keeps a business that names no officers rather than dropping it', () => {
    // A sole proprietorship files no governors. It is still a registered business at an address.
    const records = collapseToBusinesses([row({ filing_number: '99' })], 'run-a', NOW);

    expect(records).toHaveLength(1);
    expect(records[0]?.officer_names).toBeNull();
    expect(records[0]?.officer_count).toBe(0);
  });

  it('drops a row with no filing number rather than inventing one', () => {
    // There is nothing to join it to and nothing to deduplicate it against. An entity that cannot
    // be identified is not an entity, and a synthesised key would make it look like one.
    const anonymous = { ...row() };
    delete anonymous.filing_number;
    expect(collapseToBusinesses([anonymous], 'run-a', NOW)).toHaveLength(0);
  });

  it('reads coordinates as longitude-then-latitude, the order GeoJSON uses', () => {
    // Reversing these puts every Chester County business in the Indian Ocean, and the mistake is
    // invisible until something plots them.
    const records = collapseToBusinesses(
      [row({ georeferenced_latitude__longitude: { coordinates: [-75.58132, 39.94466] } })],
      'run-a',
      NOW,
    );

    expect(records[0]?.latitude).toBeCloseTo(39.94466, 4);
    expect(records[0]?.longitude).toBeCloseTo(-75.58132, 4);
  });

  it('trims the registration date to a day, matching every other published date', () => {
    expect(collapseToBusinesses([row()], 'run-a', NOW)[0]?.registration_date).toBe('1978-12-01');
  });
});
