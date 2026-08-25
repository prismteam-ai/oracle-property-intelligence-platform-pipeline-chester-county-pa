import { getContractorRosterUrl } from "@oracle-pi/config";

export type ContractorRosterEntry = {
  name: string;
  bbbGrade: string;
  bbbScore?: number;
  complaintCount?: number;
  provenance?: string;
};

export type ContractorRoster = {
  byName: Map<string, ContractorRosterEntry>;
  entries: ContractorRosterEntry[];
};

let rosterPromise: Promise<ContractorRoster | null> | null = null;

function normalizeRoster(raw: unknown): ContractorRoster | null {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { contractors?: unknown }).contractors)
      ? ((raw as { contractors: unknown[] }).contractors)
      : raw && typeof raw === "object" && Array.isArray((raw as { profiles?: unknown }).profiles)
        ? ((raw as { profiles: unknown[] }).profiles)
        : [];

  const entries: ContractorRosterEntry[] = [];
  const byName = new Map<string, ContractorRosterEntry>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const name = String(row.name ?? "").trim();
    if (!name) continue;
    const bbbGrade = String(row.bbbGrade ?? row.bbb_grade ?? row.bbbRating ?? "").trim();
    const entry: ContractorRosterEntry = {
      name,
      bbbGrade,
      bbbScore: typeof row.bbbScore === "number" ? row.bbbScore : undefined,
      complaintCount: typeof row.complaintCount === "number" ? row.complaintCount : undefined,
      provenance: typeof row.provenance === "string" ? row.provenance : undefined,
    };
    entries.push(entry);
    byName.set(name, entry);
  }
  if (entries.length === 0) return null;
  return { byName, entries };
}

/** Load the published Chester demo contractor roster once per session. */
export async function loadContractorRoster(): Promise<ContractorRoster | null> {
  if (!rosterPromise) {
    rosterPromise = (async () => {
      const url = getContractorRosterUrl("chester-demo");
      if (!url) return null;
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const json: unknown = await res.json();
        return normalizeRoster(json);
      } catch {
        return null;
      }
    })();
  }
  return rosterPromise;
}

export function clearContractorRosterCache(): void {
  rosterPromise = null;
}

export function lookupContractorBbb(
  roster: ContractorRoster | null | undefined,
  contractorName: unknown,
): string | null {
  const name = String(contractorName ?? "").trim();
  if (!name || !roster) return null;
  return roster.byName.get(name)?.bbbGrade ?? null;
}
