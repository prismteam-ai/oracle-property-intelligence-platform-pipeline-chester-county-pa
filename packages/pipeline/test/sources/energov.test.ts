import { describe, expect, it } from 'vitest';

import { computeDaysOpen } from '../../src/sources/energov';

const NOW = new Date('2026-08-22T00:00:00.000Z');

describe('computeDaysOpen', () => {
  it('measures a closed permit from opening to closing', () => {
    expect(computeDaysOpen('2020-01-01', '2020-01-31', NOW)).toBe(30);
  });

  it('measures an open permit from opening to today', () => {
    // This is what makes "permits that have remained open for many years" a live question.
    expect(computeDaysOpen('2016-08-22', null, NOW)).toBe(3652);
  });

  it('returns null when there is no opening date', () => {
    // An unknown duration must never be reported as zero — zero reads as "closed immediately".
    expect(computeDaysOpen(null, '2020-01-31', NOW)).toBeNull();
  });

  it('returns null for an unparseable date rather than NaN', () => {
    expect(computeDaysOpen('not-a-date', null, NOW)).toBeNull();
    expect(computeDaysOpen('2020-01-01', 'not-a-date', NOW)).toBeNull();
  });

  it('returns null when the close date precedes the open date', () => {
    // Upstream data does contain inverted pairs; a negative duration would sort to the top of
    // any "longest open" list and poison the primary lead view.
    expect(computeDaysOpen('2020-06-01', '2019-01-01', NOW)).toBeNull();
  });

  it('counts a same-day open and close as zero', () => {
    expect(computeDaysOpen('2020-01-01', '2020-01-01', NOW)).toBe(0);
  });
});
