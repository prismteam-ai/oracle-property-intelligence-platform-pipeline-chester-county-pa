import { useEffect, useState } from "react";
import type { CountySlug } from "@/counties";
import {
  fetchPublishedTableCounts,
  type PublishedTableCounts,
} from "@/published-counts";

export type PublishedCountsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; detail: string }
  | { status: "ok"; counts: PublishedTableCounts };

export function usePublishedCounts(slug: CountySlug, enabled = true): PublishedCountsState {
  const [state, setState] = useState<PublishedCountsState>({ status: "idle" });

  useEffect(() => {
    if (!enabled) {
      setState({ status: "idle" });
      return;
    }

    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      try {
        const counts = await fetchPublishedTableCounts(slug);
        if (!cancelled) setState({ status: "ok", counts });
      } catch (err) {
        if (!cancelled) {
          setState({
            status: "error",
            detail: err instanceof Error ? err.message : String(err),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [slug, enabled]);

  return state;
}

export function folioDisplay(
  state: PublishedCountsState,
  fallback: "missing" | "ellipsis" = "ellipsis",
): string {
  if (state.status === "loading") return "…";
  if (state.status === "ok" && state.counts.property) {
    return state.counts.property.total.toLocaleString("en-US");
  }
  return fallback === "missing" ? "n/a" : "…";
}
