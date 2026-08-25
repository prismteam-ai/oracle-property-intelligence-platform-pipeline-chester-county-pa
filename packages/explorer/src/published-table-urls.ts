import {
  getPermitTableIpnsKey,
  getPermitTableUrl,
  getQueryTableIpnsKey,
  getQueryTableUrl,
  hasPermitTable,
  hasQueryTable,
  type CountySlug,
} from "@oracle-pi/config";
import { resolveLatestCid, type ResolveResult } from "@/ipns-resolve";

export type CountyTableUrls = {
  query: ResolveResult | null;
  permit: ResolveResult | null;
};

const countyResolveCache = new Map<CountySlug, Promise<CountyTableUrls>>();

/** Resolve property + permit Parquet URLs for a county once per session. */
export async function resolveCountyTableUrls(slug: CountySlug): Promise<CountyTableUrls> {
  const existing = countyResolveCache.get(slug);
  if (existing) return existing;

  const promise = (async (): Promise<CountyTableUrls> => {
    const query = hasQueryTable(slug)
      ? await resolveLatestCid(getQueryTableIpnsKey(slug), getQueryTableUrl(slug))
      : null;
    const permit = hasPermitTable(slug)
      ? await resolveLatestCid(getPermitTableIpnsKey(slug), getPermitTableUrl(slug))
      : null;
    return { query, permit };
  })();

  countyResolveCache.set(slug, promise);
  return promise;
}

export async function getResolvedQueryTableUrl(slug: CountySlug): Promise<string | null> {
  const urls = await resolveCountyTableUrls(slug);
  return urls.query?.url ?? null;
}

export async function getResolvedPermitTableUrl(slug: CountySlug): Promise<string | null> {
  const urls = await resolveCountyTableUrls(slug);
  return urls.permit?.url ?? null;
}

/** Clear per-county resolution cache (tests). */
export function clearPublishedTableUrlCache(): void {
  countyResolveCache.clear();
}
