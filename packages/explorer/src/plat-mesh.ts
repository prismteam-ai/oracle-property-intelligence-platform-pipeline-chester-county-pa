import { MAP_BBOX, type CountySlug, type MuniCenter } from "@/counties";
import { COUNTY_OUTLINE } from "@/map-schematic";

export const PLAT_VB = { w: 720, h: 500 };
export const PLAT_PAD = { left: 18, top: 16, width: 684, height: 454 };

export type PlatPoint = { x: number; y: number };

export type PlatCell = {
  d: string;
  cx: number;
  cy: number;
  published: boolean;
  label: string | null;
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function projectLatLng(
  lat: number,
  lng: number,
  slug: CountySlug,
  pad = PLAT_PAD,
): PlatPoint {
  const bbox = MAP_BBOX[slug];
  const x = pad.left + ((lng - bbox.minLng) / (bbox.maxLng - bbox.minLng)) * pad.width;
  const y = pad.top + ((bbox.maxLat - lat) / (bbox.maxLat - bbox.minLat)) * pad.height;
  return { x, y };
}

export function outlinePoints(slug: CountySlug): PlatPoint[] {
  return COUNTY_OUTLINE[slug].map((p) => projectLatLng(p.lat, p.lng, slug));
}

export function outlinePathFromPoints(points: PlatPoint[]): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  return `M ${first.x} ${first.y} ${rest.map((p) => `L ${p.x} ${p.y}`).join(" ")} Z`;
}

function pointInPolygon(x: number, y: number, poly: PlatPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function dist2(a: PlatPoint, b: PlatPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function shortMuniLabel(name: string): string {
  return name
    .replace(/ Borough$/i, "")
    .replace(/ City$/i, "")
    .replace(/ Township$/i, "")
    .toUpperCase();
}

/** Schematic municipal mesh (~80 irregular parcels, clipped to county). Not cadastral truth. */
export function platCells(
  slug: CountySlug,
  published: MuniCenter[],
): { outline: string; outlinePts: PlatPoint[]; cells: PlatCell[] } {
  const outlinePts = outlinePoints(slug);
  const outline = outlinePathFromPoints(outlinePts);
  const cols = 10;
  const rows = 8;
  const rng = mulberry32(
    slug === "chester" || slug === "chester-demo" ? 42029 : slug.length * 997,
  );
  const verts: PlatPoint[][] = [];

  for (let j = 0; j <= rows; j++) {
    const row: PlatPoint[] = [];
    for (let i = 0; i <= cols; i++) {
      const bx = PLAT_PAD.left + (i / cols) * PLAT_PAD.width;
      const by = PLAT_PAD.top + (j / rows) * PLAT_PAD.height;
      const jx = i === 0 || i === cols ? 0 : (rng() - 0.5) * (PLAT_PAD.width / cols) * 0.44;
      const jy = j === 0 || j === rows ? 0 : (rng() - 0.5) * (PLAT_PAD.height / rows) * 0.44;
      row.push({ x: bx + jx, y: by + jy });
    }
    verts.push(row);
  }

  const raw: Array<{ d: string; cx: number; cy: number }> = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = verts[j][i];
      const b = verts[j][i + 1];
      const c = verts[j + 1][i + 1];
      const d = verts[j + 1][i];
      const cx = (a.x + b.x + c.x + d.x) / 4;
      const cy = (a.y + b.y + c.y + d.y) / 4;
      raw.push({
        d: `M ${a.x} ${a.y} L ${b.x} ${b.y} L ${c.x} ${c.y} L ${d.x} ${d.y} Z`,
        cx,
        cy,
      });
    }
  }

  const cells: PlatCell[] = raw.map((cell) => ({
    ...cell,
    published: false,
    label: null,
  }));

  const inside = cells
    .map((cell, index) => ({ cell, index }))
    .filter(({ cell }) => pointInPolygon(cell.cx, cell.cy, outlinePts));

  const used = new Set<number>();
  for (const muni of published) {
    const target = projectLatLng(muni.lat, muni.lng, slug);
    let best = -1;
    let bestD = Infinity;
    for (const { cell, index } of inside) {
      if (used.has(index)) continue;
      const d = dist2({ x: cell.cx, y: cell.cy }, target);
      if (d < bestD) {
        bestD = d;
        best = index;
      }
    }
    if (best >= 0) {
      used.add(best);
      cells[best].published = true;
      cells[best].label = shortMuniLabel(muni.name);
    }
  }

  return { outline, outlinePts, cells };
}
