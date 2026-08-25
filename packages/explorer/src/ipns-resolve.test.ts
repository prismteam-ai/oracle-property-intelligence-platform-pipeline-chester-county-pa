import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearIpnsResolveCache,
  extractCidFromIpfsUrl,
  resolveLatestCid,
} from "./ipns-resolve.ts";

describe("ipns-resolve", () => {
  afterEach(() => {
    clearIpnsResolveCache();
    vi.restoreAllMocks();
  });

  it("extracts CID from /ipfs/ URLs", () => {
    expect(
      extractCidFromIpfsUrl(
        "https://ipfs.filebase.io/ipfs/QmZcSkDKh3rYMdR4vEzguHf3TKemNQCwyJeZGC7cZPqbtv",
      ),
    ).toBe("QmZcSkDKh3rYMdR4vEzguHf3TKemNQCwyJeZGC7cZPqbtv");
  });

  it("returns live /ipfs URL when HEAD exposes x-ipfs-roots", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ "x-ipfs-roots": '["QmNewRootCid1234567890abcdefghijklmnop"]' }),
      })),
    );

    const result = await resolveLatestCid(
      "k51qzi5uqu5dj0c05c9wfurmcc8k2u9ab2g5huvu99uzc8j9knko565skvphk1",
      "https://ipfs.filebase.io/ipfs/QmPinnedFallback",
    );

    expect(result.mode).toBe("live");
    expect(result.url).toBe("https://ipfs.filebase.io/ipfs/QmNewRootCid1234567890abcdefghijklmnop");
    expect(result.cid).toBe("QmNewRootCid1234567890abcdefghijklmnop");
  });

  it("falls back to pinned URL when HEAD fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
        headers: new Headers(),
      })),
    );

    const fallback = "https://ipfs.filebase.io/ipfs/QmPinnedFallback";
    const result = await resolveLatestCid("k51test", fallback);

    expect(result.mode).toBe("pinned");
    expect(result.url).toBe(fallback);
    expect(result.cid).toBe("QmPinnedFallback");
  });

  it("uses fallback when no IPNS key is configured", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const fallback = "https://ipfs.filebase.io/ipfs/QmPinnedOnly";
    const result = await resolveLatestCid(null, fallback);

    expect(result.mode).toBe("pinned");
    expect(result.url).toBe(fallback);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
