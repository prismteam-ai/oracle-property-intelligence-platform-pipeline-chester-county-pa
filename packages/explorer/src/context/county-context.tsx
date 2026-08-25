import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  COUNTY_PROFILES,
  getCountyProfile,
  type CountyProfile,
  type CountySlug,
  type DatasetKind,
} from "@/counties";

type CountyContextValue = {
  county: CountyProfile;
  setCountySlug: (slug: CountySlug) => void;
  /** True for either Chester (real) or Chester (demo data). */
  isPrimary: boolean;
  datasetKind: DatasetKind;
};

const CountyContext = createContext<CountyContextValue | null>(null);

export function CountyProvider({ children }: { children: ReactNode }) {
  const [slug, setSlug] = useState<CountySlug>("chester");

  const setCountySlug = useCallback((next: CountySlug) => {
    setSlug(next);
  }, []);

  const value = useMemo(() => {
    const county = getCountyProfile(slug);
    return {
      county,
      setCountySlug,
      isPrimary: county.role === "primary",
      datasetKind: county.datasetKind,
    };
  }, [slug, setCountySlug]);

  return <CountyContext.Provider value={value}>{children}</CountyContext.Provider>;
}

export function useCounty(): CountyContextValue {
  const ctx = useContext(CountyContext);
  if (!ctx) throw new Error("useCounty must be used within CountyProvider");
  return ctx;
}

export { COUNTY_PROFILES };
