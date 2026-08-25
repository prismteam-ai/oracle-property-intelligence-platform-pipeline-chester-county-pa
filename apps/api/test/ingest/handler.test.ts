import type * as ClientS3 from '@aws-sdk/client-s3';
import type * as PowertoolsMetrics from '@aws-lambda-powertools/metrics';
import type * as PipelineRun from '@oracle/pipeline/run';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the scheduled ingestion reports about itself.
 *
 * The alarm on `IngestRunSucceeded` fires when the metric is absent for 25 hours, so the metric is
 * the only thing standing between a nightly job that quietly stopped publishing and nobody
 * noticing. It was emitted on every non-throwing run — and `executeRun` does not throw when the
 * publication gate fails, it records `partial` and exports nothing. The alarm could not fire.
 *
 * These cases exist because that defect passed a green suite: there was no test for this handler
 * at all.
 */

const addMetric = vi.fn<(name: string, unit: unknown, value: number) => void>();
const send = vi.fn<(command: unknown) => Promise<Record<string, unknown>>>();
const executeRun = vi.fn<typeof PipelineRun.executeRun>();

vi.mock('@aws-lambda-powertools/metrics', async (importOriginal) => {
  const actual = await importOriginal<typeof PowertoolsMetrics>();
  return {
    ...actual,
    Metrics: class {
      addMetric = addMetric;
      publishStoredMetrics = vi.fn<() => void>();
    },
  };
});

vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const actual = await importOriginal<typeof ClientS3>();
  return {
    ...actual,
    S3Client: class {
      send = send;
    },
  };
});

vi.mock('@oracle/pipeline/run', () => ({ executeRun }));

const { handler } = await import('../../src/ingest/handler');

const context = { getRemainingTimeInMillis: () => 60_000 } as never;

/** A run as `executeRun` returns it. `status` is what the publication gate decided. */
const runResult = (status: string) =>
  ({
    run: {
      runId: 'run-test',
      status,
      totals: { properties: 193_232, permits: 72_606, businesses: 102_336 },
    },
  }) as never;

const metricNames = () => addMetric.mock.calls.map((call) => call[0]);

beforeEach(() => {
  addMetric.mockReset();
  send.mockReset();
  executeRun.mockReset();
  vi.stubEnv('SITE_BUCKET_NAME', 'site-bucket');
  vi.stubEnv('ARTIFACT_BUCKET_NAME', 'artifact-bucket');
  // Every hydrate and publish succeeds; a GetObject returns bytes, a PutObject returns nothing.
  send.mockResolvedValue({ Body: { transformToByteArray: async () => new Uint8Array([1]) } });
});

describe('handler', () => {
  it('reports success only when the gate passed and every artifact published', async () => {
    executeRun.mockResolvedValue(runResult('succeeded'));

    const result = await handler({}, context);

    expect(result.complete).toBe(true);
    expect(result.publishedFiles).toBe(4);
    expect(metricNames()).toContain('IngestRunSucceeded');
    expect(metricNames()).not.toContain('IngestRunFailed');
  });

  it('does not report success when the publication gate failed', async () => {
    // The defect. `executeRun` returns `partial` and does not throw, so the old handler counted a
    // run that exported nothing as a success and the alarm stayed green forever.
    executeRun.mockResolvedValue(runResult('partial'));

    const result = await handler({}, context);

    expect(result.complete).toBe(false);
    expect(metricNames()).not.toContain('IngestRunSucceeded');
    expect(metricNames()).toContain('IngestRunFailed');
  });

  it('does not report success when an artifact failed to upload', async () => {
    // The gate and the upload fail independently: a passing gate does not mean the bytes landed.
    executeRun.mockResolvedValue(runResult('succeeded'));
    send.mockImplementation(async (command) => {
      const name = (command as { constructor: { name: string } }).constructor.name;
      if (name === 'PutObjectCommand') throw new Error('S3 refused the upload');
      return { Body: { transformToByteArray: async () => new Uint8Array([1]) } };
    });

    await expect(handler({}, context)).rejects.toThrow(/refused the upload/);
    expect(metricNames()).not.toContain('IngestRunSucceeded');
    expect(metricNames()).toContain('IngestRunFailed');
  });

  it('counts and rethrows when the run itself fails', async () => {
    // A scheduled run that fails quietly is indistinguishable from one that never fired.
    executeRun.mockRejectedValue(new Error('the county timed out'));

    await expect(handler({}, context)).rejects.toThrow(/county timed out/);
    expect(metricNames()).toEqual(['IngestRunFailed']);
  });

  it('refuses to run without somewhere to write the dataset', async () => {
    vi.stubEnv('SITE_BUCKET_NAME', '');

    await expect(handler({}, context)).rejects.toThrow(/SITE_BUCKET_NAME/);
  });
});
