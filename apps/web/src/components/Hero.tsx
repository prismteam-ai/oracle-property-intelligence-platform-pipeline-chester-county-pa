import { useEffect, useState } from 'react';

import type { DatasetSummary } from '../data/queries';

/**
 * The page's opening statement.
 *
 * Leads with the parcel count because scale is the first thing anyone needs to know about a
 * property dataset, then immediately shows how much of it is sourced versus generated. Those two
 * facts together are the whole claim this product makes; putting the second one in the hero rather
 * than a footnote is the point.
 */

const format = (value: number) => value.toLocaleString('en-US');

interface HeroProps {
  summary: DatasetSummary;
  generatedRoofAges?: number;
}

export function Hero({ summary, generatedRoofAges }: HeroProps) {
  const sourced = summary.properties + summary.sourcedPermits;
  const generated = summary.generatedPermits;
  const total = sourced + generated;

  const sourcedShare = total === 0 ? 0 : (sourced / total) * 100;
  const generatedShare = total === 0 ? 0 : (generated / total) * 100;

  // The bar grows from zero once, on mount. Starting at the final width would make the split read
  // as decoration; watching it resolve makes it read as a measurement.
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <header className="hero">
      <p className="hero__eyebrow">Chester County, Pennsylvania</p>
      <p className="hero__figure">{format(summary.properties)}</p>
      <p className="hero__unit">Parcels · {format(summary.permits)} permits</p>

      <div className="provenance-bar">
        <div
          className="provenance-bar__track"
          role="img"
          aria-label={`${format(sourced)} sourced records and ${format(generated)} generated records, of ${format(total)} total`}
        >
          <div
            className="provenance-bar__segment provenance-bar__segment--sourced"
            style={{ width: grown ? `${sourcedShare}%` : '0%' }}
          />
          <div
            className="provenance-bar__segment provenance-bar__segment--generated"
            style={{ width: grown ? `${generatedShare}%` : '0%' }}
          />
        </div>

        <div className="provenance-bar__legend">
          <div className="provenance-bar__item">
            <span className="provenance-bar__count">{format(sourced)}</span>
            <span className="provenance-bar__label">
              <span
                className="provenance-bar__swatch"
                style={{ background: 'var(--sourced)' }}
                aria-hidden="true"
              />
              Sourced
            </span>
          </div>

          <div className="provenance-bar__item">
            <span className="provenance-bar__count">{format(generated)}</span>
            <span className="provenance-bar__label">
              <span
                className="provenance-bar__swatch"
                style={{ background: 'var(--generated)' }}
                aria-hidden="true"
              />
              Generated
            </span>
          </div>

          <div className="provenance-bar__item">
            <span className="provenance-bar__count">{format(summary.geocoded)}</span>
            <span className="provenance-bar__label">Geocoded</span>
          </div>

          <div className="provenance-bar__item">
            <span className="provenance-bar__count">{format(summary.openPermits)}</span>
            <span className="provenance-bar__label">Permits still open</span>
          </div>
        </div>

        <p className="provenance-bar__note">
          Everything sourced comes from Chester County&rsquo;s own published records. The generated
          share exists because Pennsylvania issues building permits municipally, the county issues
          none at all, and neither the state contractor registry nor BBB can be read lawfully by
          machine
          {generatedRoofAges !== undefined && generatedRoofAges > 0 && (
            <>
              {' '}
              — a further {format(generatedRoofAges)} parcels carry a generated roof age for the
              same reason
            </>
          )}
          . Generated values are marked wherever they appear.
        </p>
      </div>
    </header>
  );
}
