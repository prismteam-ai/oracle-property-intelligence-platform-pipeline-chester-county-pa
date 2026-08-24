import { useEffect, useState } from "react";
import type { CountySlug } from "@/counties";
import { resolveCountyTableUrls, type CountyTableUrls } from "@/published-table-urls";

export type ResolvedTableUrlsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; detail: string }
  | { status: "ok"; urls: CountyTableUrls };

export function useResolvedTableUrls(slug: CountySlug, enabled = true): ResolvedTableUrlsState {
  const [state, setState] = useState<ResolvedTableUrlsState>({ status: "idle" });

  useEffect(() => {
    if (!enabled) {
      setState({ status: "idle" });
      return;
    }

    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      try {
        const urls = await resolveCountyTableUrls(slug);
        if (!cancelled) setState({ status: "ok", urls });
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
