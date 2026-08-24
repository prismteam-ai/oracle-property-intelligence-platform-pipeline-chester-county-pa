import type { ReactNode } from "react";
import { IDLE_STATUS_HINT } from "@/copy";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export { IDLE_STATUS_HINT };

export type ChipVariant =
  | "published"
  | "unpublished"
  | "skipped"
  | "null"
  | "idle"
  | "fallback"
  | "empty";

const LABELS: Record<ChipVariant, string> = {
  published: "Published",
  unpublished: "Unpublished",
  skipped: "Skipped",
  null: "NULL by design",
  idle: "Idle",
  fallback: "Fallback",
  empty: "0 matching rows",
};

export function StatusChip({
  variant,
  children,
  className,
  hint,
}: {
  variant: ChipVariant;
  children?: ReactNode;
  className?: string;
  hint?: string;
}) {
  const chip = (
    <span className={cn("explorer-chip", `explorer-chip--${variant}`, hint && "cursor-help", className)}>
      {children ?? LABELS[variant]}
    </span>
  );

  if (!hint) return chip;

  return (
    <Tooltip>
      <TooltipTrigger delay={250} closeDelay={100} render={chip} />
      <TooltipContent side="bottom" align="end">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}
