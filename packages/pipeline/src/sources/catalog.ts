/**
 * Every upstream this pipeline touches, with the evidence behind each one.
 *
 * Kept as data rather than scattered string literals so the run summary, the UI and
 * `docs/source-constraints.md` all describe the same reality, and so a reviewer can see the
 * complete surface of what we read in a single file.
 *
 * The `limitations` on each entry are not apologies — they are the answer to the story's
 * "Identify slow source sites or constrained data sources" criterion, and each carries the
 * observed evidence (an HTTP status, a robots.txt directive, a terms-of-use clause).
 */

import type { SourceLimitation } from '@oracle/schema';

export interface SourceDefinition {
  /** Stable key written into `source_system` on every record from this source. */
  system: string;
  label: string;
  /** The county this source actually describes. */
  county: string;
  isPrimaryCounty: boolean;
  baseUrl: string;
  /** Whether the pipeline can currently read this source at all. */
  available: boolean;
  limitations: SourceLimitation[];
}

const CHESCO_AGOL = 'https://services.arcgis.com/G4S1dGvn7PIgYd6Y/arcgis/rest/services';
const CHESCO_SERVER = 'https://gisprodops.chesco.org/server/rest/services';

export const PARCELS: SourceDefinition = {
  system: 'chesco_arcgis_parcels',
  label: 'Chester County GIS — Parcels (assessor)',
  county: 'Chester',
  isPrimaryCounty: true,
  baseUrl: `${CHESCO_AGOL}/Parcels_owners/FeatureServer/0`,
  available: true,
  limitations: [
    {
      kind: 'partial',
      detail:
        'The assessment roll publishes no year-built column. Confirmed absent from the iasWorld ' +
        'CAMA-backed layer itself, not merely omitted from this copy, so roof age has no assessor ' +
        'basis. The Planning Commission construction layer covers a small slice of the county ' +
        'and is the only authoritative year built available.',
      evidence: `${CHESCO_SERVER}/GIS_Services/iasWorld_OpLayers_D_GIS_CL2/MapServer/0 field list`,
    },
    {
      kind: 'partial',
      detail:
        'MODIFY_DATE is sparsely populated and unusable as an incremental watermark, so a ' +
        'windowed refresh is not possible against this layer and every run is a full pull. ' +
        'Change is still measured per row: each row is hashed over its content columns and ' +
        'diffed against the previous published Parquet.',
      evidence: 'MODIFY_DATE null on sampled records despite recent edits',
    },
    {
      kind: 'licensing',
      detail:
        'Published CC BY-NC-SA; the county GIS Access Policy restricts redistribution without ' +
        'written consent. Attribution is carried on every record and in the UI.',
      evidence: 'AGOL item licenseInfo, Chester County GIS Access Policy',
    },
  ],
};

export const WELL_PERMITS: SourceDefinition = {
  system: 'chesco_energov_well_permits',
  label: 'Chester County Health Dept — Well Permits (Tyler EnerGov)',
  county: 'Chester',
  isPrimaryCounty: true,
  baseUrl: `${CHESCO_SERVER}/EnerGov_Services/EnerGov_Data_D_CL2/MapServer/11`,
  available: true,
  limitations: [
    {
      kind: 'partial',
      detail:
        'Health Department permits, not construction. Chester County issues no building permits ' +
        'at all; these are the only county-level permits that exist and are included because they ' +
        'are genuinely parcel-linked with real open and close dates.',
      evidence: 'County AGOL org scan of 2,582 items returned no building-permit layer',
    },
  ],
};

export const SEWAGE_PERMITS: SourceDefinition = {
  system: 'chesco_energov_sewage_permits',
  label: 'Chester County Health Dept — Sewage Permits (Tyler EnerGov)',
  county: 'Chester',
  isPrimaryCounty: true,
  baseUrl: `${CHESCO_SERVER}/EnerGov_Services/EnerGov_Data_D_CL2/MapServer/12`,
  available: true,
  limitations: WELL_PERMITS.limitations,
};

export const RESIDENTIAL_CONSTRUCTION: SourceDefinition = {
  system: 'chesco_residential_construction',
  label: 'Chester County Planning Commission — Residential Construction (year built)',
  county: 'Chester',
  isPrimaryCounty: true,
  baseUrl: `${CHESCO_AGOL}/Residential_Construction/FeatureServer/0`,
  available: true,
  limitations: [
    {
      kind: 'partial',
      detail:
        'Covers new-home construction only — 7,190 parcels of 194,715, built 2018-2022. Supplies ' +
        'the sole authoritative year built in the dataset; every other parcel has none, and its ' +
        'roof age is generated rather than inferred from a year the county does not publish.',
      evidence: 'Layer record count; field alias "Year Built"; last edited 2024-03',
    },
  ],
};

/**
 * Registered businesses, from the Commonwealth's open data portal rather than the agency's search.
 *
 * The Department of State's own portal at `file.dos.pa.gov` returns HTTP 403 to every non-browser
 * client and disallows automated agents in `robots.txt`. Recording that and stopping would have
 * put business records in the unavailable list beside the HICPA registry, which is where the
 * evidence appears to point and is nonetheless wrong: the same agency publishes the same
 * registrations on `data.pa.gov` as a public-domain work, unauthenticated, and answers a county
 * query on the first request. A source declared unavailable while it answers is a worse error than
 * one declared available and never read.
 */
export const BUSINESS_REGISTRATIONS: SourceDefinition = {
  system: 'pa_dos_registered_businesses',
  label: 'PA Department of State — Registered Businesses (PA Open Data Portal)',
  county: 'Chester',
  isPrimaryCounty: true,
  baseUrl: 'https://data.pa.gov/resource/xvd7-5r2c.json',
  available: true,
  limitations: [
    {
      kind: 'partial',
      detail:
        'Published one row per business-officer pair rather than per business: 172,195 Chester ' +
        'rows carry 102,336 distinct filing numbers. The extras are officers of the same entity ' +
        'and are folded into one record each, keeping the officer names.',
      evidence: 'count(1) vs count(distinct filing_number) over $where shortcountyname=Chester',
    },
    {
      kind: 'partial',
      detail:
        'A registration is evidence a business was formed at an address, not that it trades ' +
        'there now. Statutory limits on removing dissolved entities mean the file lists more ' +
        'active businesses than exist, and many filings carry a registered agent or accountant ' +
        'address rather than a premises.',
      evidence: 'Dataset description, data.pa.gov resource xvd7-5r2c',
    },
    {
      kind: 'access_denied',
      detail:
        'The agency search at file.dos.pa.gov is not the route used: it refuses non-browser ' +
        'clients outright. The open data portal carries the same registrations under a public ' +
        'domain licence, which is why this source is available at all.',
      evidence: 'https://file.dos.pa.gov/search/business -> HTTP 403',
    },
  ],
};

/**
 * Sources the story asks for that have no lawful automated feed.
 *
 * These are declared rather than omitted so the run summary can state plainly what is missing and
 * why. Records for these fields are generated and marked `synthetic`; see `docs/provenance.md`.
 */
export const UNAVAILABLE_SOURCES: SourceDefinition[] = [
  {
    system: 'municipal_roofing_permits',
    label: 'Municipal roofing permits (73 Chester County municipalities)',
    county: 'Chester',
    isPrimaryCounty: true,
    baseUrl: 'https://bor-westchester-pa.smartgovcommunity.com/',
    available: false,
    limitations: [
      {
        kind: 'access_denied',
        detail:
          'Pennsylvania issues building permits municipally, not at county level. West Chester ' +
          'Borough — the demo target — disallows automated access to its permit records.',
        evidence: 'robots.txt: Disallow: /PermittingPublic/, /Parcels/, /ApplicationPublic/',
      },
    ],
  },
  {
    system: 'pa_ag_hicpa',
    label: 'PA Attorney General — Home Improvement Contractor registry',
    county: 'Statewide',
    isPrimaryCounty: false,
    baseUrl: 'https://hicsearch.attorneygeneral.gov/',
    available: false,
    limitations: [
      {
        kind: 'access_denied',
        detail:
          'The registry is behind a WAF that rejects all non-browser clients. No API and no bulk ' +
          'export exist. A Right-to-Know request is the only compliant route.',
        evidence: 'HTTP 403 on every endpoint; redirect to /blocked/',
      },
    ],
  },
  {
    system: 'bbb_contractor_ratings',
    label: 'Better Business Bureau — contractor ratings',
    county: 'Statewide',
    isPrimaryCounty: false,
    baseUrl: 'https://www.bbb.org/',
    available: false,
    limitations: [
      {
        kind: 'access_denied',
        detail:
          'No self-serve API exists and the terms of use prohibit automated collection. Ingesting ' +
          'BBB data is not lawfully possible without a partner agreement.',
        evidence: 'api.bbb.org returns HTTP 401 (partner-gated); bbb.org/terms-of-use',
      },
    ],
  },
];
