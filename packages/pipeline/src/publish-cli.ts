import * as path from 'node:path';
import { parseArgs } from 'node:util';

import { appendRun, readLedger } from './ledger';
import { credentialsFromEnv, publishArtifacts, publishPlan } from './publish';

/**
 * Publish the current dataset to IPFS.
 *
 * Dry runs by default. `--confirm` performs the real upload, mirroring the Oracle operating
 * contract: the pipeline prepares and validates, a human commits the publish. Content-addressed
 * data cannot be withdrawn once it propagates, so that direction is deliberately not the default.
 */
const { values } = parseArgs({
  options: {
    confirm: { type: 'boolean', default: false },
    county: { type: 'string', default: 'chester' },
    'data-dir': { type: 'string', default: path.join(process.cwd(), 'data') },
  },
});

const dataDir = path.resolve(values['data-dir'] ?? 'data');
const county = values.county ?? 'chester';
const dryRun = values.confirm !== true;

const credentials = credentialsFromEnv();
if (credentials === null) {
  console.error(
    'Missing Filebase credentials. Set FILEBASE_API_KEY, FILEBASE_SECRET_KEY and ' +
      'FILEBASE_BUCKET_NAME (see .secrets.env).',
  );
  process.exit(1);
}

console.log(`Publish plan — county=${county} ${dryRun ? '(dry run)' : '(LIVE)'}`);
for (const item of publishPlan(dataDir, county)) {
  console.log(`  ${item.artifact}`);
  console.log(`      ${item.filePath}`);
  console.log(`      -> s3://<bucket>/${item.objectKey}  ipns:${item.ipnsLabel}`);
}
console.log('');

const outcome = await publishArtifacts(credentials, { dataDir, county, dryRun });

for (const artifact of outcome.published) {
  const megabytes = (artifact.bytes / 1024 / 1024).toFixed(2);
  console.log(`${dryRun ? '·' : '✓'} ${artifact.artifact} (${megabytes} MB)`);
  if (!dryRun) {
    console.log(`      cid  ${artifact.cid}`);
    console.log(`      ipns ${artifact.ipnsName}`);
    console.log(`      url  ${artifact.gatewayUrl}`);
  }
}

for (const skip of outcome.skipped) {
  console.log(`! skipped ${skip.artifact} — ${skip.reason}`);
}

// Record what was published against the run that produced it, so the artifact addresses travel
// with the run history rather than living only in this terminal output.
if (!dryRun && outcome.published.length > 0) {
  const ledger = await readLedger(dataDir, county);
  const latest = ledger.runs[0];

  if (latest !== undefined) {
    await appendRun(dataDir, { ...latest, published: outcome.published });
    console.log(`\nRecorded ${outcome.published.length} artifacts against run ${latest.runId}.`);
  }
}

if (dryRun) {
  console.log('\nDry run only. Re-run with --confirm to publish for real.');
} else {
  console.log(
    '\nPublished. Set these on the web app to read from IPFS instead of the site origin:',
  );
  for (const artifact of outcome.published) {
    if (artifact.artifact === 'query-table')
      console.log(`  VITE_PROPERTY_IPNS=${artifact.ipnsName}`);
    if (artifact.artifact === 'permit-table')
      console.log(`  VITE_PERMIT_IPNS=${artifact.ipnsName}`);
  }
}
