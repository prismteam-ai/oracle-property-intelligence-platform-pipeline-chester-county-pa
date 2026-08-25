import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { COUNTY_PROFILES } from "@/context/county-context";
import { useCounty } from "@/context/county-context";
import { COUNTY_PICKER_DESCRIPTION } from "@/copy";
import type { CountySlug } from "@/counties";

function jobSubtitle(job: (typeof COUNTY_PROFILES)[number]["job"]): string {
  switch (job) {
    case "demo":
      return "Labeled synthetic signals for roof age, open roofing permits, contractor/BBB";
    case "primary":
      return "Published county records";
    case "roof-age":
      return "Construction year (roof-age proxy) from PASDA";
    default:
      return "Used when Chester is missing a source";
  }
}

export function CountyPickerDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { county, setCountySlug } = useCounty();
  const [filter, setFilter] = useState("");

  const filtered = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return COUNTY_PROFILES;
    return COUNTY_PROFILES.filter(
      (c) =>
        c.shortLabel.toLowerCase().includes(needle) ||
        c.label.toLowerCase().includes(needle) ||
        c.fips.includes(needle) ||
        c.slug.includes(needle),
    );
  }, [filter]);

  const select = (slug: CountySlug) => {
    setCountySlug(slug);
    onOpenChange(false);
    setFilter("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" showCloseButton>
        <DialogHeader>
          <DialogTitle>Switch county</DialogTitle>
          <DialogDescription>{COUNTY_PICKER_DESCRIPTION}</DialogDescription>
        </DialogHeader>
        <div className="explorer-dialog-body">
          <label className="explorer-dialog-field">
            Filter counties
            <Input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Name, state, or FIPS"
              autoComplete="off"
            />
          </label>
          <ul className="explorer-county-list" role="listbox" aria-label="Counties">
            {filtered.map((c) => (
              <li key={c.slug}>
                <button
                  type="button"
                  role="option"
                  aria-selected={c.slug === county.slug}
                  onClick={() => select(c.slug)}
                >
                  <span className="font-medium text-foreground">{c.shortLabel}</span>
                  <span className="text-xs text-muted-foreground">{c.label}</span>
                  <span className="text-xs text-muted-foreground">{jobSubtitle(c.job)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function CountyPickerTrigger({ onClick }: { onClick: () => void }) {
  const { county } = useCounty();
  return (
    <button type="button" className="explorer-place-picker" onClick={onClick}>
      <span>{county.shortLabel}</span>
      <ChevronDown className="size-3 opacity-65" aria-hidden />
    </button>
  );
}
