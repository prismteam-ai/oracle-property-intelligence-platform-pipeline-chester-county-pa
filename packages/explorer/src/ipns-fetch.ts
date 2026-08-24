export type FetchJsonResult<T> =
  | { ok: true; data: T; url: string }
  | { ok: false; error: string; url: string };

/** Fetch JSON from a public IPNS/HTTPS URL (idle path, no Neon). */
export async function fetchJson<T>(url: string | null | undefined): Promise<FetchJsonResult<T>> {
  if (!url) {
    return { ok: false, error: "URL not configured in packages/config/chester.json", url: "" };
  }
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
      return {
        ok: false,
        error: `HTTP ${res.status} ${res.statusText}`,
        url,
      };
    }
    const data = (await res.json()) as T;
    return { ok: true, data, url };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      url,
    };
  }
}
