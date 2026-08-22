/**
 * Provenance markers.
 *
 * Four of the signals this product surfaces — roof age, roofing permits, contractor identity and
 * BBB rating — have no lawful public feed for Chester County, so they are generated. Someone
 * looking at a lead list has to be able to tell, at a glance and without reading documentation,
 * which numbers came from a county record and which did not. That distinction is a first-class
 * part of the interface, not a footnote.
 */

export type Tier = 'authoritative' | 'derived' | 'synthetic' | string;

const TIER_COPY: Record<string, { label: string; title: string; className: string }> = {
  authoritative: {
    label: 'Sourced',
    title: 'Retrieved from an official public source, with the request recorded.',
    className: 'tag tag--sourced',
  },
  derived: {
    label: 'Derived',
    title: 'Computed from sourced fields.',
    className: 'tag tag--derived',
  },
  synthetic: {
    label: 'Generated',
    title: 'Generated. No lawful public source exists for this field — not source-backed.',
    className: 'tag tag--generated',
  },
};

export function ProvenanceTag({ tier }: { tier: Tier }) {
  const copy = TIER_COPY[tier] ?? {
    label: tier,
    title: 'Unknown provenance.',
    className: 'tag',
  };

  return (
    <span className={copy.className} title={copy.title}>
      {copy.label}
    </span>
  );
}

const BASIS_COPY: Record<string, string> = {
  built_year: 'assessor year built',
  last_roof_permit: 'last roofing permit',
  construction_year_proxy: 'county construction year',
  synthetic: 'generated',
  unknown: 'unknown',
};

/** Roof age is never shown without saying what it is based on. */
export function RoofAge({ years, basis }: { years: number | null; basis: string }) {
  if (years === null) {
    return <span className="muted">unknown</span>;
  }

  const generated = basis === 'synthetic';

  return (
    <span className={generated ? 'value value--generated' : 'value'}>
      {years} yr
      <span className="value__basis" title={`Basis: ${BASIS_COPY[basis] ?? basis}`}>
        {BASIS_COPY[basis] ?? basis}
      </span>
    </span>
  );
}
