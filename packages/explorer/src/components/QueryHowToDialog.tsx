import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  QUERY_HOW_LABEL,
  queryHowKindFromDataset,
  queryHowSections,
} from "@/copy";
import { useCounty } from "@/context/county-context";
import { hasPermitTable } from "@oracle-pi/config";
import { usePublishedCounts } from "@/use-published-counts";

export function QueryHowToDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { county, datasetKind } = useCounty();
  const kind = queryHowKindFromDataset(datasetKind);
  const countyName = county.shortLabel;
  const withPermits = hasPermitTable(county.slug);
  const publishedCounts = usePublishedCounts(county.slug, withPermits);
  const permitCounts =
    publishedCounts.status === "ok" ? publishedCounts.counts.permits : null;
  const sections = queryHowSections(kind, countyName, withPermits ? permitCounts : null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" showCloseButton>
        <DialogHeader>
          <DialogTitle>{QUERY_HOW_LABEL}</DialogTitle>
          <DialogDescription>
            What this page can search, and what stays empty on purpose.
          </DialogDescription>
        </DialogHeader>
        <dl className="explorer-howto">
          {sections.map((section) => (
            <div key={section.title}>
              <dt>{section.title}</dt>
              <dd>{section.body}</dd>
            </div>
          ))}
        </dl>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
