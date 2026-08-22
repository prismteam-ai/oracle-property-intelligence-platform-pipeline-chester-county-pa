import { describe, expect, it } from 'vitest';

import { isOpenStatus } from '../src/permit';

describe('isOpenStatus', () => {
  it('treats a department-prefixed issued permit as open', () => {
    // Chester County prefixes every status with the issuing department. Exact-match comparison
    // classified the entire county as closed, which silently emptied the core lead query.
    expect(isOpenStatus('HD - Issued')).toBe(true);
    expect(isOpenStatus('HD - In Testing')).toBe(true);
    expect(isOpenStatus('HD - Permit Application Received')).toBe(true);
  });

  it('treats department-prefixed terminal statuses as closed', () => {
    expect(isOpenStatus('HD - Approved')).toBe(false);
    expect(isOpenStatus('HD - Expired')).toBe(false);
  });

  it('handles bare statuses without a department prefix', () => {
    expect(isOpenStatus('Issued')).toBe(true);
    expect(isOpenStatus('Completed')).toBe(false);
    expect(isOpenStatus('void')).toBe(false);
  });

  it('accepts colon and pipe separators as well as hyphen', () => {
    expect(isOpenStatus('BLDG: Issued')).toBe(true);
    expect(isOpenStatus('BLDG | Finaled')).toBe(false);
  });

  it('ignores case and surrounding whitespace', () => {
    expect(isOpenStatus('  hd - APPROVED  ')).toBe(false);
    expect(isOpenStatus('  hd - PENDING  ')).toBe(true);
  });

  it('defaults an unrecognised status to open', () => {
    // Permitting systems invent new in-flight states constantly but rarely new terminal ones.
    // Erring toward open costs a wasted call; erring toward closed loses the lead entirely.
    expect(isOpenStatus('HD - Awaiting Third Party Review')).toBe(true);
  });

  it('treats null and empty as not open', () => {
    expect(isOpenStatus(null)).toBe(false);
    expect(isOpenStatus('   ')).toBe(false);
  });
});
