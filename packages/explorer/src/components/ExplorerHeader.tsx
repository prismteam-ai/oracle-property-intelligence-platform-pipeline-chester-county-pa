import { useState, type ReactNode } from "react";
import { ProductMark } from "@/components/ProductMark";
import { CountyPickerDialog } from "@/components/CountyPickerDialog";
import { IDLE_STATUS_HINT, StatusChip } from "@/components/StatusChip";
import { ROUTES, type RouteId } from "@/nav";
import { cn } from "@/lib/utils";
import { useCounty } from "@/context/county-context";
import { ChevronDown } from "lucide-react";

export function ExplorerHeader({
  route,
  onNavigate,
}: {
  route: RouteId;
  onNavigate: (id: RouteId) => void;
}) {
  const [countyOpen, setCountyOpen] = useState(false);
  const { county } = useCounty();
  const sheetTitle = county.shortLabel;

  return (
    <>
      <header className="explorer-top">
        <div className="explorer-top__row">
          <ProductMark />
          <button
            type="button"
            className="explorer-place-picker explorer-county-title"
            onClick={() => setCountyOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={countyOpen}
            aria-label={`County: ${sheetTitle}`}
          >
            <span className="explorer-county-title__name">{sheetTitle}</span>
            <ChevronDown className="explorer-county-title__chevron" aria-hidden />
          </button>
          <nav className="explorer-tabs" aria-label="Views" role="tablist">
            {ROUTES.map((r) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                className="explorer-tab"
                aria-selected={route === r.id}
                aria-controls={`view-${r.id}`}
                id={`tab-${r.id}`}
                onClick={() => onNavigate(r.id)}
              >
                {r.label}
              </button>
            ))}
          </nav>
          <StatusChip variant="idle" className="explorer-idle" hint={IDLE_STATUS_HINT} />
        </div>
      </header>
      <CountyPickerDialog open={countyOpen} onOpenChange={setCountyOpen} />
    </>
  );
}

export function ExplorerView({
  id,
  route,
  children,
}: {
  id: RouteId;
  route: RouteId;
  children: ReactNode;
}) {
  if (route !== id) return null;
  return (
    <section
      id={`view-${id}`}
      role="tabpanel"
      aria-labelledby={`tab-${id}`}
      tabIndex={0}
      className={cn("py-2")}
    >
      {children}
    </section>
  );
}
