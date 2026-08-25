/** Calendar day from DuckDB DATE/TIMESTAMP. Never Date#toString (seconds + local TZ). */
export function formatSaleDate(value: unknown): string | null {
  if (value == null || value === "") return null;

  let date: Date | null = null;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === "number" && Number.isFinite(value)) {
    date = new Date(value);
  } else {
    const raw = String(value).trim();
    if (!raw) return null;
    const isoDay = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoDay) {
      return formatUtcDay(
        Date.UTC(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3])),
      );
    }
    date = new Date(raw);
  }

  if (!date || Number.isNaN(date.getTime())) return null;

  const dateOnly =
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0;

  if (dateOnly) {
    return formatUtcDay(date.getTime());
  }

  const localMidnight =
    date.getHours() === 0 &&
    date.getMinutes() === 0 &&
    date.getSeconds() === 0 &&
    date.getMilliseconds() === 0;

  if (localMidnight) {
    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(date);
  }

  return formatUtcDay(date.getTime());
}

function formatUtcDay(utcMs: number): string {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(utcMs));
}
