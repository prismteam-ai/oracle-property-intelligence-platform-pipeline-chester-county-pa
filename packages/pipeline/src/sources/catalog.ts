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
        'No year-built column is published. Confirmed absent from the iasWorld CAMA-backed layer ' +
        'itself, not merely omitted from this copy, so roof age has no assessor basis countywide.',
      evidence: `${CHESCO_SERVER}/GIS_Services/iasWorld_OpLayers_D_GIS_CL2/MapServer/0 field list`,
    },
    {
      kind: 'partial',
      detail:
        'MODIFY_DATE is sparsely populated and unusable as an incremental watermark; full refresh ' +
        'with a content hash diff on UPI is used instead.',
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

export const ADDRESS_POINTS: SourceDefinition = {
  system: 'chesco_arcgis_address_points',
  label: 'Chester County GIS — Site Address Points',
  county: 'Chester',
  isPrimaryCounty: true,
  baseUrl: `${CHESCO_AGOL}/Site_Address_Points/FeatureServer/0`,
  available: true,
  limitations: [],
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
  label: 'Chester County Planning Commission — Residential Construction',
  county: 'Chester',
  isPrimaryCounty: true,
  baseUrl: `${CHESCO_AGOL}/Residential_Construction/FeatureServer/0`,
  available: true,
  limitations: [
    {
      kind: 'partial',
      detail:
        'Covers new-home construction only (~7,190 parcels of 194,715). Supplies the sole ' +
        'authoritative construction-year basis available for roof age.',
      evidence: 'Layer record count; last edited 2024-03',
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

export const AVAILABLE_SOURCES: SourceDefinition[] = [
  PARCELS,
  WELL_PERMITS,
  SEWAGE_PERMITS,
  RESIDENTIAL_CONSTRUCTION,
];

export const ALL_SOURCES: SourceDefinition[] = [...AVAILABLE_SOURCES, ...UNAVAILABLE_SOURCES];
