import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";

type QueryResultsPaginationProps = {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  label?: string;
};

function pageRangeLabel(page: number, pageSize: number, total: number): string {
  if (total === 0) return "0 results";
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  return `${start.toLocaleString("en-US")}–${end.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;
}

function visiblePages(current: number, totalPages: number): (number | "ellipsis")[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: (number | "ellipsis")[] = [1];
  if (current > 3) pages.push("ellipsis");
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  for (let p = start; p <= end; p++) pages.push(p);
  if (current < totalPages - 2) pages.push("ellipsis");
  pages.push(totalPages);
  return pages;
}

export function QueryResultsPagination({
  page,
  pageSize,
  total,
  onPageChange,
  disabled = false,
  label = "Results pagination",
}: QueryResultsPaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const range = pageRangeLabel(page, pageSize, total);

  if (total === 0) return null;

  const pages = visiblePages(page, totalPages);
  const showPager = total > pageSize;

  return (
    <div className="explorer-query-pagination">
      <p className="explorer-query-pagination__range" aria-live="polite">
        {range}
      </p>
      {showPager ? (
        <Pagination aria-label={label} className="mx-0 w-auto justify-end max-sm:w-full max-sm:justify-between">
          <PaginationContent className="max-sm:w-full max-sm:justify-between">
            <PaginationItem>
              <PaginationPrevious
                disabled={disabled || page <= 1}
                onClick={() => {
                  if (!disabled && page > 1) onPageChange(page - 1);
                }}
              />
            </PaginationItem>
            <PaginationItem className="explorer-query-pagination__compact">
              <span className="explorer-query-pagination__status">
                {page.toLocaleString("en-US")} / {totalPages.toLocaleString("en-US")}
              </span>
            </PaginationItem>
            {pages.map((p, i) =>
              p === "ellipsis" ? (
                <PaginationItem
                  key={`ellipsis-${i}`}
                  className="explorer-query-pagination__pages"
                >
                  <PaginationEllipsis />
                </PaginationItem>
              ) : (
                <PaginationItem key={p} className="explorer-query-pagination__pages">
                  <PaginationLink
                    isActive={p === page}
                    disabled={disabled}
                    tabIndex={p === page ? -1 : undefined}
                    onClick={() => {
                      if (!disabled && p !== page) onPageChange(p);
                    }}
                  >
                    {p}
                  </PaginationLink>
                </PaginationItem>
              ),
            )}
            <PaginationItem>
              <PaginationNext
                disabled={disabled || page >= totalPages}
                onClick={() => {
                  if (!disabled && page < totalPages) onPageChange(page + 1);
                }}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      ) : null}
    </div>
  );
}
