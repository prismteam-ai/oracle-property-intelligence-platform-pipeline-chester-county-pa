import { parseArgs } from 'node:util';
import * as path from 'node:path';

import { RunTrigger, runTriggerSchema } from '@oracle/schema';

import { executeRun } from './run';

/**
 * Pipeline entry point.
 *
 * `just ingest -- --limit 200` runs a fast smoke pull; `just ingest` pulls the full county.
 */
const { values } = parseArgs({
  options: {
    limit: { type: 'string' },
    'data-dir': { type: 'string', default: path.join(process.cwd(), 'data') },
    trigger: { type: 'string', default: RunTrigger.Manual },
  },
});

const limit = values.limit === undefined ? undefined : Number.parseInt(values.limit, 10);

if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
  console.error(`--limit must be a positive integer, received "${values.limit}"`);
  process.exit(1);
}

const trigger = runTriggerSchema.safeParse(values.trigger);

if (!trigger.success) {
  // A scheduler that mistypes its own name would otherwise record its runs as manual, which is
  // the one thing the field exists to distinguish.
  console.error(`--trigger must be one of ${runTriggerSchema.options.join(', ')}`);
  process.exit(1);
}

const dataDir = path.resolve(values['data-dir'] ?? 'data');

console.log(`Chester County ingestion${limit ? ` — limit=${limit}` : ''}`);
console.log(`Data directory: ${dataDir}\n`);

const started = Date.now();
const { run, propertyParquet, permitParquet } = await executeRun({
  dataDir,
  trigger: trigger.data,
  ...(limit === undefined ? {} : { limit }),
});

console.log(`Run ${run.runId} — ${run.status}\n`);

console.log('Sources');
for (const source of run.sources) {
  const coverage = source.coverage.isPrimary
    ? source.coverage.countyName
    : `${source.coverage.countyName} (fallback)`;
  const loaded = source.recordsLoaded.toLocaleString('en-US');
  const seconds = (source.fetchDurationMs / 1000).toFixed(1);
  console.log(`  ${source.recordsLoaded > 0 ? '✓' : '·'} ${source.sourceLabel}`);
  console.log(`      ${loaded} records · ${coverage} · ${seconds}s`);
  for (const limitation of source.limitations) {
    console.log(`      ! ${limitation.kind}: ${limitation.detail.slice(0, 100)}…`);
  }
}

console.log('\nTotals');
console.log(`  properties : ${run.totals.properties.toLocaleString('en-US')}`);
console.log(`  permits    : ${run.totals.permits.toLocaleString('en-US')}`);
console.log(`  businesses : ${run.totals.businesses.toLocaleString('en-US')}`);
console.log(`  inserted   : ${run.totals.inserted.toLocaleString('en-US')}`);

if (run.validation !== null) {
  const v = run.validation;
  console.log('\nPublication gate');
  console.log(
    `  rows ${v.parquetRowCount.toLocaleString('en-US')} · distinct parcels ${v.distinctParcelCount.toLocaleString('en-US')}`,
  );
  console.log(`  duplicates ${v.duplicateParcelCount} · nulls ${v.nullParcelCount}`);
  console.log(`  ${v.passed ? 'PASSED' : `FAILED — ${v.failureReason ?? 'unknown'}`}`);
}

if (run.notes.length > 0) {
  console.log('\nNotes');
  for (const note of run.notes) console.log(`  · ${note}`);
}

if (run.validation?.passed === true) {
  console.log(`\nArtifacts`);
  console.log(`  ${propertyParquet}`);
  console.log(`  ${permitParquet}`);
}

console.log(`\nCompleted in ${((Date.now() - started) / 1000).toFixed(1)}s`);
