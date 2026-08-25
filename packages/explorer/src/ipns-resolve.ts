const FILEBASE_GATEWAY = "https://ipfs.filebase.io";

export type ResolveMode = "live" | "pinned";

export type ResolveResult = {
  url: string;
  mode: ResolveMode;
  cid: string | null;
  ipnsKey: string | null;
};

const sessionCache = new Map<string, ResolveResult>();

/** Extract a root CID from a Filebase/IPFS gateway URL (`/ipfs/<cid>`). */
export function extractCidFromIpfsUrl(url: string): string | null {
  const match = url.match(/\/ipfs\/([^/?#]+)/i);
  return match?.[1] ?? null;
}

/** Extract an IPNS key from a gateway URL (`/ipns/<key>`). */
export function extractIpnsKeyFromUrl(url: string): string | null {
  const match = url.match(/\/ipns\/([^/?#]+)/i);
  return match?.[1] ?? null;
}

function parseCidFromHeaders(headers: Headers): string | null {
  const roots = headers.get("x-ipfs-roots");
  if (roots) {
    try {
      const parsed = JSON.parse(roots) as unknown;
      if (Array.isArray(parsed) && parsed[0]) return String(parsed[0]);
      if (typeof parsed === "string" && parsed) return parsed;
    } catch {
      const first = roots.split(",")[0]?.trim();
      if (first) return first;
    }
  }

  const etag = headers.get("etag");
  if (etag) {
    const cleaned = etag.replace(/"/g, "").trim();
    if (cleaned.startsWith("Qm") || cleaned.startsWith("bafy")) return cleaned;
  }

  return null;
}

function isLikelyCid(value: string): boolean {
  return value.startsWith("Qm") || value.startsWith("bafy");
}

/**
 * Resolve a stable IPNS name to the current immutable `/ipfs/<cid>` URL once per session.
 * Falls back to `fallbackUrl` (pinned CID or IPNS URL from config) when resolution fails.
 */
export async function resolveLatestCid(
  ipnsKey: string | null | undefined,
  fallbackUrl: string | null | undefined,
): Promise<ResolveResult> {
  const fallback = fallbackUrl?.trim() ?? "";
  const cacheKey = `${ipnsKey ?? ""}|${fallback}`;
  const cached = sessionCache.get(cacheKey);
  if (cached) return cached;

  const fallbackCid = fallback ? extractCidFromIpfsUrl(fallback) : null;

  if (!ipnsKey?.trim()) {
    const result: ResolveResult = {
      url: fallback,
      mode: "pinned",
      cid: fallbackCid,
      ipnsKey: null,
    };
    sessionCache.set(cacheKey, result);
    return result;
  }

  try {
    const res = await fetch(`${FILEBASE_GATEWAY}/ipns/${ipnsKey}`, {
      method: "HEAD",
      redirect: "follow",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    const cid = parseCidFromHeaders(res.headers);
    if (!cid || !isLikelyCid(cid)) {
      throw new Error("No CID in gateway response headers");
    }

    const result: ResolveResult = {
      url: `${FILEBASE_GATEWAY}/ipfs/${cid}`,
      mode: "live",
      cid,
      ipnsKey,
    };
    sessionCache.set(cacheKey, result);
    return result;
  } catch {
    const result: ResolveResult = {
      url: fallback,
      mode: "pinned",
      cid: fallbackCid,
      ipnsKey,
    };
    sessionCache.set(cacheKey, result);
    return result;
  }
}

/** Clear resolver cache (tests). */
export function clearIpnsResolveCache(): void {
  sessionCache.clear();
}

export function formatResolveProvenance(result: ResolveResult | null): string {
  if (!result) return "not configured";
  if (result.mode === "live" && result.cid) {
    return `live IPNS → ${result.cid.slice(0, 8)}…`;
  }
  if (result.cid) {
    return `pinned contract → ${result.cid.slice(0, 8)}…`;
  }
  return result.mode === "live" ? "live IPNS" : "pinned contract fallback";
}
