import { chesterConfig, chesterDemoConfig } from "@oracle-pi/config";
import { CHESTER_DEMO_UI_BADGE, MISSING } from "@/copy";
import { MUNI_CATALOG } from "@/counties";
import { platCells, PLAT_VB } from "@/plat-mesh";
import { StatusChip } from "@/components/StatusChip";
import { useCounty } from "@/context/county-context";
import { folioDisplay, usePublishedCounts } from "@/use-published-counts";

export function PlatSheet() {
  const { county, datasetKind } = useCounty();
  const slug = county.slug;
  const isChesterGeo = datasetKind === "chester-real" || datasetKind === "chester-demo";
  const published = isChesterGeo ? MUNI_CATALOG[slug].filter((m) => m.published) : [];
  const { outline, cells } = platCells(slug, published);
  const muniCount = isChesterGeo
    ? (datasetKind === "chester-demo"
        ? chesterDemoConfig
        : chesterConfig
      ).ingest.publishedMunicipalities.length
    : 0;
  const countsState = usePublishedCounts(slug, isChesterGeo);
  const folios = isChesterGeo ? folioDisplay(countsState) : MISSING;
  const sheetName = county.shortLabel;

  return (
    <figure className="plat-sheet">
      <div className="plat-sheet__titleblock">
        <h1 className="plat-sheet__h1">
          {sheetName.toUpperCase()}
          <span>Pennsylvania</span>
        </h1>
        <p className="plat-sheet__coverage">Municipal coverage (73 municipalities)</p>
        <p className="plat-sheet__note">Schematic, not to scale. Not a sales map.</p>
        <div className="plat-sheet__instruments" aria-hidden>
          <svg className="plat-sheet__compass-svg" viewBox="0 0 48 56" width="42" height="49">
            <line x1="24" y1="8" x2="24" y2="48" />
            <line x1="8" y1="28" x2="40" y2="28" />
            <polygon points="24,4 27,12 21,12" />
            <text x="24" y="18" textAnchor="middle">
              N
            </text>
          </svg>
          <svg className="plat-sheet__scale-svg" viewBox="0 0 140 28" width="140" height="28">
            <line x1="4" y1="8" x2="136" y2="8" />
            <line x1="4" y1="4" x2="4" y2="12" />
            <line x1="70" y1="6" x2="70" y2="10" />
            <line x1="136" y1="4" x2="136" y2="12" />
            <text x="4" y="24">
              0
            </text>
            <text x="128" y="24" textAnchor="end">
              15 mi
            </text>
          </svg>
        </div>
      </div>

      <div className="plat-sheet__face">
        <svg
          className="plat-sheet__svg"
          viewBox={`0 0 ${PLAT_VB.w} ${PLAT_VB.h}`}
          role="img"
          aria-labelledby="plat-title plat-desc"
        >
          <title id="plat-title">
            {isChesterGeo
              ? `Chester County municipal coverage, ${muniCount} of 73 published`
              : `${sheetName} schematic (fallback, not Chester)`}
          </title>
          <desc id="plat-desc">
            Schematic county outline with municipal parcels. Olive fills are published
            municipalities. Empty parcels are coverage holes. Not to scale. Not a sales map.
          </desc>
          <defs>
            <clipPath id="plat-clip">
              <path d={outline} />
            </clipPath>
          </defs>
          <rect x="0" y="0" width={PLAT_VB.w} height={PLAT_VB.h} className="plat-sheet__paper" />
          <g clipPath="url(#plat-clip)">
            {cells.map((cell, i) => (
              <path
                key={i}
                d={cell.d}
                className={cell.published ? "plat-sheet__parcel plat-sheet__parcel--published" : "plat-sheet__parcel"}
              />
            ))}
          </g>
          <path d={outline} className="plat-sheet__county" />
          {cells
            .filter((c) => c.published && c.label)
            .map((cell) => (
              <text
                key={cell.label}
                x={cell.cx}
                y={cell.cy + 3}
                textAnchor="middle"
                className="plat-sheet__muni-label"
              >
                {cell.label}
              </text>
            ))}
        </svg>
      </div>

      <figcaption className="plat-sheet__legend">
        <p className="plat-sheet__legend-title">Legend</p>
        <ul>
          <li>
            <span className="plat-swatch plat-swatch--olive" aria-hidden />
            <span>
              Published municipality. {folios} folios. {muniCount || "0"} of 73.
              {isChesterGeo ? (
                <>
                  {" "}
                  <StatusChip variant="idle" /> Neon paused.
                </>
              ) : (
                <>
                  {" "}
                  <StatusChip variant="fallback" />
                </>
              )}
            </span>
          </li>
          <li>
            <span className="plat-swatch plat-swatch--hole" aria-hidden />
            <span>
              Coverage hole. Municipality not yet ingested.
              {isChesterGeo ? ` ${73 - muniCount} of 73.` : " Fallback county is not a Chester fill."}
            </span>
          </li>
          <li>
            <span className="plat-swatch plat-swatch--dash" aria-hidden />
            <span>
              Permit records published separately; not in the folio count.{" "}
              <StatusChip variant="published" />
            </span>
          </li>
        </ul>
        <div className="plat-sheet__notes">
          <p className="plat-sheet__legend-title">Notes</p>
          <ul>
            <li>
              <span className="plat-tick" aria-hidden />
              <span>Appraisal GIS on published municipalities only. {muniCount} of 73 on the sheet.</span>
            </li>
            <li>
              <span className="plat-tick" aria-hidden />
              <span>Permit records published separately; excluded from the folio count.</span>
            </li>
            <li>
              <span className="plat-tick" aria-hidden />
              <span>
                {datasetKind === "chester-demo" ? (
                  <>
                    <code>built_year</code> fills are labeled synthetic_demo. {CHESTER_DEMO_UI_BADGE}
                  </>
                ) : (
                  <>
                    <code>built_year</code> NULL. Neon idle after publish.
                  </>
                )}
              </span>
            </li>
          </ul>
        </div>
      </figcaption>
    </figure>
  );
}

export function PlatCartouche() {
  const { county } = useCounty();
  return (
    <div className="plat-sheet__cartouche">
      <p className="plat-sheet__stamp-title">Pipeline explorer plat</p>
      <dl>
        <div>
          <dt>Drawn by</dt>
          <dd>Oracle</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>See survey notes</dd>
        </div>
        <div>
          <dt>Scale</dt>
          <dd>N.T.S.</dd>
        </div>
        <div>
          <dt>Sheet</dt>
          <dd>1 of 1</dd>
        </div>
        <div>
          <dt>County</dt>
          <dd>{county.shortLabel}</dd>
        </div>
      </dl>
    </div>
  );
}
