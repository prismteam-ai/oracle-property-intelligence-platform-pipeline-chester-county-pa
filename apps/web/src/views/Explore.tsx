import {
  GeolocateControl,
  Map as MapLibreMap,
  NavigationControl,
  type GeoJSONSource,
  type MapMouseEvent,
} from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';

import { AsyncBoundary } from '../components/Async';
import { ProvenanceTag, RoofAge } from '../components/Provenance';
import { DEFAULT_RADIUS_MILES, DEFAULT_ROOF_AGE_THRESHOLD, WEST_CHESTER } from '../data/config';
import { findAgedRoofs, findOpenPermits, type LatLon } from '../data/queries';
import { useAsync } from '../hooks/useAsync';

/** Free vector basemap requiring no API key. Attribution is rendered by the map control. */
const BASEMAP = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

const RESULTS_SOURCE = 'results';
const RADIUS_SOURCE = 'radius';

interface Polygon {
  type: 'Polygon';
  coordinates: [number, number][][];
}

/** Approximate a circle as a polygon; MapLibre has no native circle geometry in miles. */
function circlePolygon(centre: LatLon, radiusMiles: number, steps = 96): Polygon {
  const coordinates: [number, number][] = [];
  const latDelta = radiusMiles / 69.0;
  const lonDelta = radiusMiles / (69.0 * Math.cos((centre.latitude * Math.PI) / 180));

  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * 2 * Math.PI;
    coordinates.push([
      centre.longitude + lonDelta * Math.cos(angle),
      centre.latitude + latDelta * Math.sin(angle),
    ]);
  }

  return { type: 'Polygon', coordinates: [coordinates] };
}

interface MapPanelProps {
  centre: LatLon;
  radiusMiles: number;
  points: { longitude: number; latitude: number; generated: boolean }[];
  onPick: (point: LatLon) => void;
}

function MapPanel({ centre, radiusMiles, points, onPick }: MapPanelProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  useEffect(() => {
    if (container.current === null || map.current !== null) return;

    const instance = new MapLibreMap({
      container: container.current,
      style: BASEMAP,
      center: [WEST_CHESTER.longitude, WEST_CHESTER.latitude],
      zoom: 11,
      attributionControl: { compact: true },
    });

    instance.addControl(new NavigationControl(), 'top-right');
    instance.addControl(new GeolocateControl({ trackUserLocation: false }), 'top-right');

    instance.on('click', (event: MapMouseEvent) => {
      pickRef.current({ latitude: event.lngLat.lat, longitude: event.lngLat.lng });
    });

    instance.on('load', () => {
      instance.addSource(RADIUS_SOURCE, {
        type: 'geojson',
        data: { type: 'Feature', geometry: circlePolygon(centre, radiusMiles), properties: {} },
      });
      instance.addLayer({
        id: 'radius-fill',
        type: 'fill',
        source: RADIUS_SOURCE,
        paint: { 'fill-color': '#4ba3ff', 'fill-opacity': 0.08 },
      });
      instance.addLayer({
        id: 'radius-line',
        type: 'line',
        source: RADIUS_SOURCE,
        paint: { 'line-color': '#4ba3ff', 'line-width': 1.5, 'line-dasharray': [2, 2] },
      });

      instance.addSource(RESULTS_SOURCE, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      instance.addLayer({
        id: 'results-dots',
        type: 'circle',
        source: RESULTS_SOURCE,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 14, 5],
          // Generated records are visually distinct on the map as well as in the tables.
          'circle-color': ['case', ['get', 'generated'], '#e0a13c', '#3fb950'],
          'circle-opacity': 0.85,
          'circle-stroke-width': 0.5,
          'circle-stroke-color': '#0d1117',
        },
      });

      setReady(true);
    });

    map.current = instance;
    return () => {
      instance.remove();
      map.current = null;
    };
    // Mount once; subsequent prop changes are pushed through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || map.current === null) return;
    const source = map.current.getSource(RADIUS_SOURCE) as GeoJSONSource | undefined;
    source?.setData({
      type: 'Feature',
      geometry: circlePolygon(centre, radiusMiles),
      properties: {},
    });
  }, [ready, centre, radiusMiles]);

  useEffect(() => {
    if (!ready || map.current === null) return;
    const source = map.current.getSource(RESULTS_SOURCE) as GeoJSONSource | undefined;
    source?.setData({
      type: 'FeatureCollection',
      features: points.map((point) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [point.longitude, point.latitude] },
        properties: { generated: point.generated },
      })),
    });
  }, [ready, points]);

  return <div className="map" ref={container} />;
}

export function Explore() {
  const [centre, setCentre] = useState<LatLon>(WEST_CHESTER);
  const [radius, setRadius] = useState(DEFAULT_RADIUS_MILES);
  const [minRoofAge, setMinRoofAge] = useState(DEFAULT_ROOF_AGE_THRESHOLD);

  const roofs = useAsync(
    () => findAgedRoofs(centre, radius, minRoofAge),
    [centre, radius, minRoofAge],
  );
  const permits = useAsync(
    () => findOpenPermits(centre, radius, { onlyRoofing: true, minYearsOpen: 0, limit: 250 }),
    [centre, radius],
  );

  const points = (roofs.data ?? []).map((row) => ({
    latitude: row.latitude,
    longitude: row.longitude,
    generated: row.roof_age_basis === 'synthetic',
  }));

  return (
    <div className="stack">
      <section className="card">
        <h2>Search area</h2>
        <p className="card__lede">
          Click the map to drop a pin, or use the locate control to centre on your position.
          Defaults to West Chester.
        </p>

        <div className="controls">
          <label>
            Radius
            <input
              type="range"
              min={0.5}
              max={20}
              step={0.5}
              value={radius}
              onChange={(event) => setRadius(Number(event.target.value))}
            />
            <output>{radius} mi</output>
          </label>

          <label>
            Roof older than
            <input
              type="range"
              min={0}
              max={40}
              step={1}
              value={minRoofAge}
              onChange={(event) => setMinRoofAge(Number(event.target.value))}
            />
            <output>{minRoofAge} yr</output>
          </label>

          <span className="muted">
            Pin {centre.latitude.toFixed(4)}, {centre.longitude.toFixed(4)}
          </span>
        </div>

        <MapPanel centre={centre} radiusMiles={radius} points={points} onPick={setCentre} />
      </section>

      <section className="card">
        <h2>
          Roofs older than {minRoofAge} years within {radius} miles
        </h2>
        <AsyncBoundary
          state={roofs}
          label="matching properties"
          empty={(data) => data.length === 0}
          emptyMessage="No properties match. Try a wider radius or a lower roof age."
        >
          {(data) => (
            <>
              <p className="muted">{data.length} shown, longest-standing roofs first.</p>
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Parcel</th>
                      <th>Address</th>
                      <th>Owner</th>
                      <th>Roof age</th>
                      <th className="num">Assessed</th>
                      <th className="num">Last sale</th>
                      <th className="num">Distance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.map((row) => (
                      <tr key={row.parcel_identifier}>
                        <td className="mono">{row.parcel_identifier}</td>
                        <td>{row.address_street ?? <span className="muted">—</span>}</td>
                        <td>
                          {row.owner_name ?? <span className="muted">—</span>}
                          {row.owner_is_out_of_area === true && (
                            <span className="tag tag--fallback">out of area</span>
                          )}
                        </td>
                        <td>
                          <RoofAge years={row.roof_age_years} basis={row.roof_age_basis} />
                        </td>
                        <td className="num">
                          {row.assessed_value === null
                            ? '—'
                            : `$${row.assessed_value.toLocaleString('en-US')}`}
                        </td>
                        <td className="num">{row.last_sale_date ?? '—'}</td>
                        <td className="num">{row.distance_miles} mi</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </AsyncBoundary>
      </section>

      <section className="card">
        <h2>Open roofing permits in this area</h2>
        <p className="card__lede">Longest-open first — a permit open for years is a stalled job.</p>
        <AsyncBoundary
          state={permits}
          label="open permits"
          empty={(data) => data.length === 0}
          emptyMessage="No open roofing permits in this area."
        >
          {(data) => (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Parcel</th>
                    <th>Address</th>
                    <th>Work</th>
                    <th className="num">Open for</th>
                    <th>Contractor</th>
                    <th>BBB</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((row) => (
                    <tr key={`${row.parcel_identifier}-${row.permit_number ?? ''}`}>
                      <td className="mono">{row.parcel_identifier}</td>
                      <td>{row.address_street ?? <span className="muted">—</span>}</td>
                      <td>{row.improvement_type ?? <span className="muted">—</span>}</td>
                      <td className="num">
                        {row.years_open === null ? '—' : `${row.years_open} yr`}
                      </td>
                      <td>{row.contractor_name ?? <span className="muted">—</span>}</td>
                      <td>
                        {row.contractor_bbb_rating ?? <span className="muted">—</span>}
                        {row.contractor_bbb_score !== null && (
                          <span className="muted"> ({row.contractor_bbb_score})</span>
                        )}
                      </td>
                      <td>
                        <ProvenanceTag tier={row.provenance_tier} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AsyncBoundary>
      </section>
    </div>
  );
}
