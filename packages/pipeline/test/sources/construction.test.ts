import { describe, expect, it } from 'vitest';

import { collapseToEarliestYear, transformConstructionYear } from '../../src/sources/construction';

const feature = (upi: string | null, year: number | null) => ({
  attributes: { Parcels_UPI: upi, Annual_HomeConstruction_csv_Yea: year },
});

describe('transformConstructionYear', () => {
  it('reads a UPI and year straight through', () => {
    expect(transformConstructionYear(feature('68-5-60.1', 2021))).toEqual({
      parcel_identifier: '68-5-60.1',
      built_year: 2021,
    });
  });

  it('trims the UPI so it joins against the parcel key', () => {
    // A UPI with stray whitespace joins to nothing and the row silently vanishes instead of
    // landing on its parcel.
    expect(transformConstructionYear(feature('  69-9-34  ', 2019))?.parcel_identifier).toBe(
      '69-9-34',
    );
  });

  it('drops a record with no UPI', () => {
    expect(transformConstructionYear(feature(null, 2020))).toBeNull();
    expect(transformConstructionYear(feature('   ', 2020))).toBeNull();
  });

  it('drops a record with no year rather than defaulting one', () => {
    // A missing year must not become 0 or the current year: either would put a fabricated roof
    // age on a parcel while claiming an authoritative basis.
    expect(transformConstructionYear(feature('68-5-60.1', null))).toBeNull();
  });

  it('rejects a year that cannot be a construction year', () => {
    expect(transformConstructionYear(feature('68-5-60.1', 0))).toBeNull();
    expect(transformConstructionYear(feature('68-5-60.1', 9999))).toBeNull();
  });
});

describe('collapseToEarliestYear', () => {
  it('keeps one row per parcel', () => {
    const collapsed = collapseToEarliestYear([
      { parcel_identifier: 'a', built_year: 2020 },
      { parcel_identifier: 'b', built_year: 2019 },
    ]);
    expect(collapsed).toHaveLength(2);
  });

  it('keeps the earliest year when a parcel has several living units', () => {
    // The oldest roof on the parcel. Understating a lead's urgency is the safe direction to be
    // wrong in; overstating it sends someone to a house with a five-year-old roof.
    const collapsed = collapseToEarliestYear([
      { parcel_identifier: 'a', built_year: 2022 },
      { parcel_identifier: 'a', built_year: 2018 },
      { parcel_identifier: 'a', built_year: 2020 },
    ]);
    expect(collapsed).toEqual([{ parcel_identifier: 'a', built_year: 2018 }]);
  });

  it('returns nothing for no input', () => {
    expect(collapseToEarliestYear([])).toEqual([]);
  });
});
