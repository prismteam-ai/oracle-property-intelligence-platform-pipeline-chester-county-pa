import { useEffect } from "react";
import {
  CircleMarker,
  MapContainer,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MAP_BBOX, MUNI_CATALOG, type CountySlug, type MuniCenter } from "@/counties";
import { mapMunicipalityShortcutsNote } from "@/copy";

function formatCoord(n: number): string {
  return n.toFixed(4);
}

function matchMuni(lat: number, lng: number, munis: MuniCenter[]): MuniCenter | null {
  for (const muni of munis) {
    if (Math.abs(muni.lat - lat) < 0.015 && Math.abs(muni.lng - lng) < 0.015) return muni;
  }
  return null;
}

function FitCounty({ slug }: { slug: CountySlug }) {
  const map = useMap();
  useEffect(() => {
    const b = MAP_BBOX[slug];
    map.fitBounds(
      [
        [b.minLat, b.minLng],
        [b.maxLat, b.maxLng],
      ],
      { padding: [20, 20], maxZoom: 12 },
    );
    const id = window.setTimeout(() => map.invalidateSize(), 80);
    return () => window.clearTimeout(id);
  }, [map, slug]);
  return null;
}

function ClickToPick({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function FollowDraft({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    map.panTo([lat, lng], { animate: false });
  }, [lat, lng, map]);
  return null;
}

export function CenterMapDialog({
  open,
  onOpenChange,
  countySlug,
  draft,
  onDraftChange,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  countySlug: CountySlug;
  draft: { label: string; lat: number; lng: number };
  onDraftChange: (point: { label: string; lat: number; lng: number }) => void;
  onApply: () => void;
}) {
  const munis = MUNI_CATALOG[countySlug];
  const activeMuni = matchMuni(draft.lat, draft.lng, munis);
  const countyName = countySlug.charAt(0).toUpperCase() + countySlug.slice(1);

  const pick = (lat: number, lng: number, label?: string) => {
    const muni = matchMuni(lat, lng, munis);
    onDraftChange({
      label: label ?? muni?.label ?? `Custom point (${formatCoord(lat)}, ${formatCoord(lng)})`,
      lat,
      lng,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="explorer-dialog--map sm:max-w-2xl" showCloseButton>
        <DialogHeader>
          <DialogTitle>Pick query center</DialogTitle>
          <DialogDescription>
            Click the map for {countyName} County, or a published municipality.
          </DialogDescription>
        </DialogHeader>

        <div className="explorer-map-dialog__body">
          <div className="explorer-map-stage">
            {open ? (
              <MapContainer
                className="explorer-osm"
                center={[draft.lat, draft.lng]}
                zoom={11}
                scrollWheelZoom
                attributionControl
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <FitCounty slug={countySlug} />
                <FollowDraft lat={draft.lat} lng={draft.lng} />
                <ClickToPick onPick={(lat, lng) => pick(lat, lng)} />
                {munis
                  .filter((m) => m.published)
                  .map((muni) => (
                    <CircleMarker
                      key={muni.name}
                      center={[muni.lat, muni.lng]}
                      radius={activeMuni?.name === muni.name ? 8 : 6}
                      pathOptions={{
                        color: "var(--primary)",
                        fillColor: "var(--primary)",
                        fillOpacity: activeMuni?.name === muni.name ? 1 : 0.7,
                        weight: 2,
                      }}
                      eventHandlers={{
                        click: (e) => {
                          e.originalEvent.stopPropagation();
                          pick(muni.lat, muni.lng, muni.label);
                        },
                      }}
                    />
                  ))}
                <CircleMarker
                  center={[draft.lat, draft.lng]}
                  radius={9}
                  pathOptions={{
                    color: "var(--card)",
                    fillColor: "var(--primary)",
                    fillOpacity: 1,
                    weight: 2,
                  }}
                />
              </MapContainer>
            ) : null}
          </div>

          <div className="explorer-map-muni-block">
            <p className="explorer-map-munis-note">{mapMunicipalityShortcutsNote(countySlug)}</p>
            <div className="explorer-map-munis" role="group" aria-label="Municipality shortcuts">
              {munis.map((muni) => {
                const selected = activeMuni?.name === muni.name;
                return (
                  <button
                    key={muni.name}
                    type="button"
                    className="explorer-map-muni"
                    data-selected={selected ? "" : undefined}
                    data-published={muni.published ? "" : undefined}
                    onClick={() => pick(muni.lat, muni.lng, muni.label)}
                  >
                    {muni.label.split(",")[0]}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="explorer-map-readout">
            <span className="explorer-map-readout__coords">
              {formatCoord(draft.lat)}, {formatCoord(draft.lng)}
            </span>
            <span className="explorer-map-readout__label">{draft.label}</span>
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={onApply}>
            Use this center
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
