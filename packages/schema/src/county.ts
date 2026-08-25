import { z } from 'zod';

/**
 * Which county this dataset serves, and what its municipality codes mean.
 *
 * Two identities, because the dataset uses both and they are not the same string. `slug` is what a
 * caller passes to an MCP tool; `name` is the value stored in `county_name` on every row. Comparing
 * one against the other is the mistake this file exists to prevent.
 */
export const CHESTER = { slug: 'chester', name: 'Chester' } as const;

/**
 * Chester County's 73 municipalities, by the code the parcel layer stores.
 *
 * The parcel layer publishes `MUNI` as a bare integer and carries no coded-value domain — every one
 * of its 58 fields has `"domain": null` — so `municipality` reaches the dataset as `'1'` with
 * nothing to interpret it. That is why the agent could not answer "which properties are in West
 * Chester": code 1 is West Chester Borough and nothing in the dataset said so.
 *
 * These pairs are not authored here. They were read from the county's own
 * `Chester_County_Municipalities/FeatureServer/0` layer — `MUNI_NUM` to `MUNI_NAME_FULL`, 73 rows
 * in a single unauthenticated request, on the same ArcGIS organisation and under the same GIS
 * Access Policy as the parcel layer itself. They were then checked against a mapping derived
 * independently, by joining this repository's own EnerGov permit records (which carry municipality
 * *names*) to parcels on `parcel_identifier`: **73 codes, 73 agreements, no mismatches.** Two
 * unrelated derivations of the same table.
 *
 * Held as a constant rather than a column on the published tables, which is a trade worth naming.
 * A column would be visible to anyone reading the Parquet directly and would self-heal if the
 * county ever renumbered; it would also require a schema change, a full reingest and a republish,
 * and it would cost one run its change detection because the previous artifact would lack a hashed
 * column. The constant buys the same answers for the agent and for MCP at none of that cost, and
 * leaves the published tables storing codes.
 *
 * Codes are strings because `properties.municipality` is VARCHAR; an integer here would not join.
 */
export const MUNICIPALITIES: readonly { code: string; name: string }[] = [
  { code: '1', name: 'West Chester Borough' },
  { code: '2', name: 'Malvern Borough' },
  { code: '3', name: 'Kennett Square Borough' },
  { code: '4', name: 'Avondale Borough' },
  { code: '5', name: 'West Grove Borough' },
  { code: '6', name: 'Oxford Borough' },
  { code: '7', name: 'Atglen Borough' },
  { code: '8', name: 'Parkesburg Borough' },
  { code: '9', name: 'South Coatesville Borough' },
  { code: '10', name: 'Modena Borough' },
  { code: '11', name: 'Downingtown Borough' },
  { code: '12', name: 'Honey Brook Borough' },
  { code: '13', name: 'Elverson Borough' },
  { code: '14', name: 'Spring City Borough' },
  { code: '15', name: 'Phoenixville Borough' },
  { code: '16', name: 'City of Coatesville' },
  { code: '17', name: 'North Coventry Township' },
  { code: '18', name: 'East Coventry Township' },
  { code: '19', name: 'Warwick Township' },
  { code: '20', name: 'South Coventry Township' },
  { code: '21', name: 'East Vincent Township' },
  { code: '22', name: 'Honey Brook Township' },
  { code: '23', name: 'West Nantmeal Township' },
  { code: '24', name: 'East Nantmeal Township' },
  { code: '25', name: 'West Vincent Township' },
  { code: '26', name: 'East Pikeland Township' },
  { code: '27', name: 'Schuylkill Township' },
  { code: '28', name: 'West Caln Township' },
  { code: '29', name: 'West Brandywine Township' },
  { code: '30', name: 'East Brandywine Township' },
  { code: '31', name: 'Wallace Township' },
  { code: '32', name: 'Upper Uwchlan Township' },
  { code: '33', name: 'Uwchlan Township' },
  { code: '34', name: 'West Pikeland Township' },
  { code: '35', name: 'Charlestown Township' },
  { code: '36', name: 'West Sadsbury Township' },
  { code: '37', name: 'Sadsbury Township' },
  { code: '38', name: 'Valley Township' },
  { code: '39', name: 'Caln Township' },
  { code: '40', name: 'East Caln Township' },
  { code: '41', name: 'West Whiteland Township' },
  { code: '42', name: 'East Whiteland Township' },
  { code: '43', name: 'Tredyffrin Township' },
  { code: '44', name: 'West Fallowfield Township' },
  { code: '45', name: 'Highland Township' },
  { code: '46', name: 'Londonderry Township' },
  { code: '47', name: 'East Fallowfield Township' },
  { code: '48', name: 'West Marlborough Township' },
  { code: '49', name: 'Newlin Township' },
  { code: '50', name: 'West Bradford Township' },
  { code: '51', name: 'East Bradford Township' },
  { code: '52', name: 'West Goshen Township' },
  { code: '53', name: 'East Goshen Township' },
  { code: '54', name: 'Willistown Township' },
  { code: '55', name: 'Easttown Township' },
  { code: '56', name: 'Lower Oxford Township' },
  { code: '57', name: 'Upper Oxford Township' },
  { code: '58', name: 'Penn Township' },
  { code: '59', name: 'London Grove Township' },
  { code: '60', name: 'New Garden Township' },
  { code: '61', name: 'East Marlborough Township' },
  { code: '62', name: 'Kennett Township' },
  { code: '63', name: 'Pocopson Township' },
  { code: '64', name: 'Pennsbury Township' },
  { code: '65', name: 'Birmingham Township' },
  { code: '66', name: 'Thornbury Township' },
  { code: '67', name: 'Westtown Township' },
  { code: '68', name: 'West Nottingham Township' },
  { code: '69', name: 'East Nottingham Township' },
  { code: '70', name: 'Elk Township' },
  { code: '71', name: 'New London Township' },
  { code: '72', name: 'Franklin Township' },
  { code: '73', name: 'London Britain Township' },
];

export const municipalityCodeSchema = z.string().min(1);

/**
 * The `municipalities` lookup view, as one statement.
 *
 * Returned whole rather than as a list each caller renders, because two connections register this
 * — the browser's DuckDB-WASM and the MCP server's — and a view that differed between them would
 * answer the same question two ways. The same reason `PUBLISHED_FILES` is one constant.
 *
 * Safe to run before the filesystem lockdown in `duckdb.ts`: it reads from a literal, not a file.
 */
export function municipalityViewSql(): string {
  const values = MUNICIPALITIES.map(
    (entry) => `('${entry.code}', '${entry.name.replaceAll("'", "''")}')`,
  ).join(', ');

  return `CREATE OR REPLACE VIEW municipalities AS
    SELECT * FROM (VALUES ${values}) AS t(municipality, municipality_name);`;
}
