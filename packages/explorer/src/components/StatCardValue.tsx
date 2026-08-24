import type { ReactNode } from "react";

type StatCardValueProps = {
  loading?: boolean;
  loadingLabel?: string;
  children: ReactNode;
};

/** KPI value slot with an ops-console spinner while async ingest stats load. */
export function StatCardValue({ loading, loadingLabel = "Loading", children }: StatCardValueProps) {
  if (loading) {
    return (
      <p
        className="explorer-stat-card__value explorer-stat-card__value--loading"
        role="status"
        aria-busy="true"
      >
        <span className="explorer-stat-spinner" aria-hidden="true" />
        <span className="sr-only">{loadingLabel}</span>
      </p>
    );
  }

  return <p className="explorer-stat-card__value">{children}</p>;
}
