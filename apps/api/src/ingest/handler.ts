import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import { Logger } from '@aws-lambda-powertools/logger';
import { MetricUnit, Metrics } from '@aws-lambda-powertools/metrics';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PUBLISHED_FILES, cacheControlFor } from '@oracle/pipeline/artifacts';
import { executeRun } from '@oracle/pipeline/run';
import { RunTrigger } from '@oracle/schema';
import type { Context } from 'aws-lambda';

/**
 * Scheduled ingestion, running as unattended cloud compute.
 *
 * The pipeline is filesystem-shaped and stays that way — "a shard is just a file" is the property
 * that makes it portable, and moving S3 into `@oracle/pipeline` would spend it for nothing. This
 * handler hydrates `/tmp` from the site bucket, runs exactly the ingestion `just ingest` runs, and
 * writes the results back. The only difference between a scheduled run and a developer's is where
 * the directory lives.
 *
 * **It writes the dataset to the site bucket, not to internal storage.** That is the whole point:
 * the site serves its dataset from `/dataset/`, so a run that landed anywhere else would advance a
 * ledger nobody could read and prove continuous ingestion to an audience of one CloudWatch log
 * group. Writing where CloudFront already looks is what makes the schedule visible without a
 * deploy, a build, or a second set of credentials.
 *
 * **It does not publish to IPFS.** Content-addressed data cannot be withdrawn once it propagates,
 * and `publish-cli.ts` states the rule the repository holds to: the pipeline prepares and
 * validates, a human commits the publish. A Lambda holding Filebase credentials on a cron is that
 * rule deleted while appearing to keep it. `just publish-live` remains the only thing that
 * publishes, and it is still run by a person.
 *
 * The ledger and the previous Parquets are hydrated together and both matter: the ledger is the run
 * history, the Parquets are what the row-level diff measures against. Bringing one without the
 * other produces a run that names a previous run id beside figures measured against nothing.
 *
 * One wart, stated rather than discovered: `cdk deploy` uploads the dataset bundled into the site
 * build, so deploying with a stale local copy moves the served data backwards until the next
 * scheduled run. `just refresh` — ingest, stage, deploy — is the operator path that avoids it.
 */

const logger = new Logger();
const metrics = new Metrics();
const s3 = new S3Client({});

const DATA_DIR = '/tmp/oracle';

/** Where the site serves the dataset from, matching `resolveDatasetSource()` in the web app. */
const SERVED_PREFIX = 'dataset';

const servedKey = (served: string): string => `${SERVED_PREFIX}/${served}`;

/**
 * Pull one published file into `/tmp`.
 *
 * A missing object is a legitimate first run, handled exactly as `readLedger` handles ENOENT: the
 * diff reports a first load and says so in the notes. Only a genuine transport failure is worth
 * failing the run over, and that one throws.
 */
async function hydrate(bucket: string, served: string, source: string): Promise<boolean> {
  const destination = path.join(DATA_DIR, source);

  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: servedKey(served) }));
    const body = await object.Body?.transformToByteArray();
    if (body === undefined) return false;

    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, body);
    return true;
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name === 'NoSuchKey' || name === 'NotFound') return false;
    throw error;
  }
}

async function publish(bucket: string, served: string, source: string): Promise<boolean> {
  const body = await readFile(path.join(DATA_DIR, source)).catch(() => null);

  // A run that failed the publication gate exports no Parquet. Writing nothing is correct there;
  // writing an empty object would replace a good dataset with a valid, empty one.
  if (body === null) return false;

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: servedKey(served),
      Body: body,
      ContentType: served.endsWith('.parquet')
        ? 'application/vnd.apache.parquet'
        : 'application/json',
      CacheControl: cacheControlFor(served),
    }),
  );
  return true;
}

export interface IngestResult {
  runId: string;
  status: string;
  properties: number;
  permits: number;
  businesses: number;
  publishedFiles: number;
  /** The gate passed and every artifact reached the bucket. What the success metric reports. */
  complete: boolean;
}

export async function handler(_event: unknown, context: Context): Promise<IngestResult> {
  const siteBucket = process.env['SITE_BUCKET_NAME'];
  const artifactBucket = process.env['ARTIFACT_BUCKET_NAME'];

  if (siteBucket === undefined || siteBucket === '') {
    throw new Error(
      'SITE_BUCKET_NAME is not set; the run has nowhere to read or write the dataset.',
    );
  }

  try {
    await mkdir(DATA_DIR, { recursive: true });

    // Inside the try: hydration reaches S3, and a failure here used to emit neither metric, so a
    // run that died before it started counted as neither a success nor a failure.
    const hydrated = await Promise.all(
      PUBLISHED_FILES.map((file) => hydrate(siteBucket, file.served, file.source)),
    );
    logger.info('hydrated prior dataset', { restored: hydrated.filter(Boolean).length });

    const { run } = await executeRun({
      dataDir: DATA_DIR,
      trigger: RunTrigger.ScheduledEventBridge,
    });

    const written = await Promise.all(
      PUBLISHED_FILES.map((file) => publish(siteBucket, file.served, file.source)),
    );
    const publishedFiles = written.filter(Boolean).length;

    // The run's own record, kept in internal storage rather than on the CDN: it is orchestration
    // history, not a data surface, and the rolling ledger only retains fifty entries.
    if (artifactBucket !== undefined && artifactBucket !== '') {
      await s3.send(
        new PutObjectCommand({
          Bucket: artifactBucket,
          Key: `runs/${run.runId}.json`,
          Body: JSON.stringify(run, null, 2),
          ContentType: 'application/json',
        }),
      );
    }

    // A run only succeeded if the gate passed *and* the dataset reached the bucket. `executeRun`
    // returns normally when the gate fails — it records `partial`, exports nothing, and does not
    // throw — so emitting success on any non-throwing run made the alarm watching this metric
    // incapable of firing. A nightly job that silently stopped publishing would have looked green
    // forever, which is the exact failure the alarm exists to catch.
    //
    // On a gate failure only `run-ledger.json` is written, so `publishedFiles` is 1 rather than 4.
    // Both halves are checked because they fail independently: the gate can pass and an upload
    // still fail.
    const complete = run.status === 'succeeded' && publishedFiles === PUBLISHED_FILES.length;

    if (complete) {
      metrics.addMetric('IngestRunSucceeded', MetricUnit.Count, 1);
      logger.info('ingestion complete', { runId: run.runId, status: run.status, publishedFiles });
    } else {
      metrics.addMetric('IngestRunFailed', MetricUnit.Count, 1);
      logger.error('ingestion published an incomplete dataset', {
        runId: run.runId,
        status: run.status,
        publishedFiles,
        expected: PUBLISHED_FILES.length,
      });
    }

    return {
      runId: run.runId,
      status: run.status,
      properties: run.totals.properties,
      permits: run.totals.permits,
      businesses: run.totals.businesses,
      publishedFiles,
      complete,
    };
  } catch (error) {
    // Counted and rethrown rather than swallowed. A scheduled run that fails quietly is
    // indistinguishable from one that never fired, and the alarm on this metric is what tells
    // them apart.
    metrics.addMetric('IngestRunFailed', MetricUnit.Count, 1);
    logger.error('ingestion failed', {
      error: String(error),
      remainingMs: context.getRemainingTimeInMillis(),
    });
    throw error;
  } finally {
    metrics.publishStoredMetrics();
  }
}
