/**
 * Where the published dataset lives.
 *
 * The county query table is a single Parquet file served over HTTP with byte-range support, which
 * is what lets DuckDB read only the columns and row groups a query touches instead of downloading
 * fifteen megabytes to answer `SELECT count(*)`.
 *
 * Two sources, one switch. During development the artifacts are served from the site's own origin;
 * once published they are read from the IPFS gateway by IPNS name, which always resolves to the
 * latest version. Nothing else in the app changes — the query layer only ever sees a URL.
 */

export interface DatasetSource {
  label: string;
  propertyTable: string;
  permitTable: string;
  businessTable: string;
  runLedger: string;
}

/**
 * Same-origin artifacts, deployed alongside the site bundle.
 *
 * These must be absolute URLs. DuckDB's HTTP filesystem has no notion of the page's origin, so a
 * root-relative path is interpreted as a local filename and fails with "no files found that match
 * the pattern" — which reads like a missing dataset rather than a malformed URL.
 */
function siteOriginSource(): DatasetSource {
  const origin = globalThis.location.origin;

  return {
    label: 'Site origin',
    propertyTable: `${origin}/dataset/query-table.parquet`,
    permitTable: `${origin}/dataset/permit-table.parquet`,
    businessTable: `${origin}/dataset/business-table.parquet`,
    runLedger: `${origin}/dataset/run-ledger.json`,
  };
}

/**
 * Filebase's gateway specifically, not a generic public one: byte-range support on other IPFS
 * gateways is inconsistent, and without ranges DuckDB has to fetch the entire file per query.
 */
const IPFS_GATEWAY = 'https://ipfs.filebase.io/ipns';

export function ipnsSource(
  propertyIpns: string,
  permitIpns: string,
  businessIpns: string,
): DatasetSource {
  return {
    label: 'IPFS (IPNS)',
    propertyTable: `${IPFS_GATEWAY}/${propertyIpns}`,
    permitTable: `${IPFS_GATEWAY}/${permitIpns}`,
    // The business table is served from the site until it has an IPNS name of its own; a missing
    // name would otherwise resolve to `${IPFS_GATEWAY}/undefined` and fail every business query.
    businessTable: businessIpns === '' ? `${globalThis.location.origin}/dataset/business-table.parquet` : `${IPFS_GATEWAY}/${businessIpns}`,
    runLedger: `${globalThis.location.origin}/dataset/run-ledger.json`,
  };
}

/**
 * Active source.
 *
 * `VITE_PROPERTY_IPNS` and `VITE_PERMIT_IPNS` are set once the dataset is published; until then
 * the site serves its own copy, so the app is never broken waiting on a publish.
 */
export function resolveDatasetSource(): DatasetSource {
  const propertyIpns = import.meta.env['VITE_PROPERTY_IPNS'];
  const permitIpns = import.meta.env['VITE_PERMIT_IPNS'];

  if (typeof propertyIpns === 'string' && typeof permitIpns === 'string') {
    const businessIpns = import.meta.env['VITE_BUSINESS_IPNS'];
    return ipnsSource(propertyIpns, permitIpns, typeof businessIpns === 'string' ? businessIpns : '');
  }
  return siteOriginSource();
}

/** Default map centre — West Chester, the county seat. */
export const WEST_CHESTER = { latitude: 39.9601, longitude: -75.6055 } as const;

export const DEFAULT_RADIUS_MILES = 5;
export const DEFAULT_ROOF_AGE_THRESHOLD = 15;
