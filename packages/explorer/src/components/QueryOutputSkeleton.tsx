import type { CSSProperties } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { DUCKDB_LOADING_COPY } from "@/copy";

const ROW_COUNT = 6;

export function QueryOutputSkeleton() {
  return (
    <div className="explorer-query-output__loading">
      <p className="explorer-duckdb-loading" role="status">
        {DUCKDB_LOADING_COPY}
      </p>
      <Skeleton className="explorer-query-output__count-skeleton" aria-hidden="true" />
      <div className="explorer-table-wrap explorer-table-wrap--results explorer-query-skeleton-table" aria-hidden="true">
        <div className="explorer-query-skeleton-caption">
          <Skeleton className="h-3.5 w-full max-w-xl" />
          <Skeleton className="mt-2 h-3.5 w-full max-w-md" />
        </div>
        <div className="explorer-query-skeleton-head">
          <Skeleton className="h-3 w-[5.5rem]" />
          <Skeleton className="h-3 w-10" />
          <Skeleton className="h-3 w-[4.5rem]" />
          <Skeleton className="h-3 w-12" />
        </div>
        <div className="explorer-query-skeleton-body">
          {Array.from({ length: ROW_COUNT }, (_, index) => (
            <div
              key={index}
              className="explorer-query-skeleton-row"
              style={{ "--row-delay": `${index * 45}ms` } as CSSProperties}
            >
              <div className="explorer-query-skeleton-cell explorer-query-skeleton-cell--property">
                <Skeleton className="h-3.5 w-[min(100%,12rem)]" />
                <Skeleton className="mt-1.5 h-3 w-[min(100%,14rem)]" />
              </div>
              <div className="explorer-query-skeleton-cell">
                <Skeleton className="ml-auto h-3.5 w-14" />
              </div>
              <div className="explorer-query-skeleton-cell">
                <Skeleton className="ml-auto h-3.5 w-16" />
              </div>
              <div className="explorer-query-skeleton-cell">
                <Skeleton className="ml-auto h-3.5 w-8" />
              </div>
            </div>
          ))}
        </div>
        <div className="explorer-query-pagination">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-8 w-44" />
        </div>
      </div>
    </div>
  );
}
