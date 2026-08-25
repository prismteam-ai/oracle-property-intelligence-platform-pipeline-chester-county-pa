import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import type * as ClientS3 from '@aws-sdk/client-s3';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The publish path.
 *
 * This is the one irreversible thing the pipeline does — content-addressed data cannot be
 * withdrawn once it propagates — and until now nothing tested it. Three of the cases below cover
 * behaviour that had never executed in any run: the IPNS quota fallback, the missing-CID refusal,
 * and the Bearer header whose file comment records that it cost an hour to find.
 *
 * Mocked at the S3 client layer rather than behind a hand-rolled port, following the precedent in
 * `apps/api/test/agent/spend-guard.test.ts`. That way the assertions see the command the code
 * actually builds instead of an interface that can drift away from it. `node:fs/promises` is left
 * real: a twelve-byte file in a temp directory is cheaper than a fake one.
 */

const send = vi.fn<(command: unknown) => Promise<Record<string, unknown>>>();

vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const actual = await importOriginal<typeof ClientS3>();
  return {
    ...actual,
    S3Client: class {
      send = send;
    },
  };
});

const {
  PublishError,
  credentialsFromEnv,
  ensureIpnsName,
  publishArtifacts,
  publishPlan,
  uploadArtifact,
} = await import('../src/publish');

const CREDENTIALS = { apiKey: 'key', secretKey: 'secret', bucket: 'bucket' };

let directories: string[] = [];

/** A data directory holding whichever artifacts a case needs. */
async function dataDirWith(artifacts: readonly string[]): Promise<string> {
  const dataDir = await mkdtempDir();
  const tables = path.join(dataDir, 'query-tables', 'chester');
  await mkdir(tables, { recursive: true });
  for (const name of artifacts) await writeFile(path.join(tables, name), 'parquet-bytes');
  return dataDir;
}

async function mkdtempDir(): Promise<string> {
  const { mkdtemp } = await import('node:fs/promises');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'oracle-publish-'));
  directories.push(dataDir);
  return dataDir;
}

beforeEach(() => {
  send.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  directories = [];
});

describe('publishPlan', () => {
  it('gives each artifact its own IPNS label, so republishing one cannot repoint another', () => {
    // An IPNS name is a stable public address. A shared label would swap one dataset under
    // consumers who are already resolving another.
    const labels = publishPlan('/data').map((item) => item.ipnsLabel);

    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('oracle-query-table-chester');
  });

  it('covers the business table, so a published dataset is not missing a third of itself', () => {
    expect(publishPlan('/data').map((item) => item.artifact)).toContain('business-table');
  });
});

describe('credentialsFromEnv', () => {
  it('returns all three values when the environment carries them', () => {
    vi.stubEnv('FILEBASE_API_KEY', 'key');
    vi.stubEnv('FILEBASE_SECRET_KEY', 'secret');
    vi.stubEnv('FILEBASE_BUCKET_NAME', 'bucket');

    expect(credentialsFromEnv()).toEqual(CREDENTIALS);
  });

  it('returns null when one is blank rather than passing an empty secret to the signer', () => {
    // An empty secret reaches SigV4 and fails as a signature error, which reads like a wrong key
    // rather than a variable nobody set.
    vi.stubEnv('FILEBASE_API_KEY', 'key');
    vi.stubEnv('FILEBASE_SECRET_KEY', '');
    vi.stubEnv('FILEBASE_BUCKET_NAME', 'bucket');

    expect(credentialsFromEnv()).toBeNull();
  });
});

describe('publishArtifacts', () => {
  it('never constructs a request on a dry run, which is the default', async () => {
    // Dry run is what `just publish` does. A default that could reach the network is a
    // destructive default.
    const dataDir = await dataDirWith(['query-table.parquet']);

    const outcome = await publishArtifacts(CREDENTIALS, { dataDir, dryRun: true });

    expect(send).not.toHaveBeenCalled();
    expect(outcome.published[0]?.cid).toBe('(dry-run)');
    expect(outcome.published[0]?.bytes).toBeGreaterThan(0);
  });

  it('skips an artifact that is not on disk instead of failing the whole publish', async () => {
    // A run that exported two of three tables should still publish the two.
    const dataDir = await dataDirWith(['query-table.parquet']);

    const outcome = await publishArtifacts(CREDENTIALS, { dataDir, dryRun: true });

    expect(outcome.published).toHaveLength(1);
    expect(outcome.skipped.length).toBeGreaterThan(0);
  });
});

describe('uploadArtifact', () => {
  it('puts the object and then heads it, because the CID only arrives in metadata', async () => {
    // A successful PUT does not mean the object reached IPFS. The HEAD is the pin check.
    send.mockResolvedValueOnce({}).mockResolvedValueOnce({ Metadata: { cid: 'bafy123' } });
    const dataDir = await dataDirWith(['query-table.parquet']);

    const result = await uploadArtifact(
      CREDENTIALS,
      path.join(dataDir, 'query-tables', 'chester', 'query-table.parquet'),
      'query-tables/chester/query-table.parquet',
    );

    expect(send).toHaveBeenCalledTimes(2);
    expect(result.cid).toBe('bafy123');
  });

  it('refuses to record an artifact the head returned no CID for', async () => {
    // No CID means the object may not be pinned. Recording it would publish an address that
    // resolves to nothing.
    send.mockResolvedValueOnce({}).mockResolvedValueOnce({ Metadata: {} });
    const dataDir = await dataDirWith(['query-table.parquet']);

    await expect(
      uploadArtifact(
        CREDENTIALS,
        path.join(dataDir, 'query-tables', 'chester', 'query-table.parquet'),
        'query-tables/chester/query-table.parquet',
      ),
    ).rejects.toThrow(/may not be pinned/);
  });
});

describe('ensureIpnsName', () => {
  const respond = (body: unknown, ok = true): void => {
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<Response>>(async () =>
        Promise.resolve({
          ok,
          status: ok ? 200 : 500,
          statusText: ok ? 'OK' : 'Error',
          text: async () => Promise.resolve(JSON.stringify(body)),
          json: async () => Promise.resolve(body),
        } as unknown as Response),
      ),
    );
  };

  it('sends the base64 pair as a Bearer token rather than as Basic auth', async () => {
    // Basic auth with the same pair returns 401 ERR_INVALID_TOKEN, which reads as a wrong key
    // rather than a wrong scheme. An hour to find, one header to fix, and nothing checked it.
    respond([{ label: 'oracle-query-table-chester', network_key: 'k12' }]);

    await ensureIpnsName(CREDENTIALS, 'oracle-query-table-chester', 'bafy123');

    const call = vi.mocked(globalThis.fetch).mock.calls[0];
    const headers = (call?.[1] as { headers?: Record<string, string> } | undefined)?.headers ?? {};
    const expected = `Bearer ${Buffer.from('key:secret').toString('base64')}`;
    expect(Object.values(headers)).toContain(expected);
  });

  it('reads network_key rather than label, which is the name the caller supplied', async () => {
    // The field that looks like the name is the caller's own label. Reading it yields a record
    // that was created perfectly well and an address that resolves nowhere.
    respond([{ label: 'oracle-query-table-chester', network_key: 'k12' }]);

    await expect(
      ensureIpnsName(CREDENTIALS, 'oracle-query-table-chester', 'bafy123'),
    ).resolves.toBe('k12');
  });

  it('returns null when the plan is out of IPNS names, so a pinned artifact still publishes', async () => {
    // A quota is not a publish failure: the artifact is pinned and reachable by CID, and only
    // mutability is lost. This path had never run.
    // The listing succeeds and finds no existing record; the create is what hits the quota. Only
    // that call is guarded, which is correct — a listing failure is a real failure.
    const responses = [
      { ok: true, status: 200, statusText: 'OK', text: async () => Promise.resolve('[]') },
      {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        text: async () => Promise.resolve('ERR_TOO_MANY_NAMES'),
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<Response>>(async () =>
        Promise.resolve(responses.shift() as unknown as Response),
      ),
    );

    await expect(
      ensureIpnsName(CREDENTIALS, 'oracle-query-table-chester', 'bafy'),
    ).resolves.toBeNull();
  });
});

describe('PublishError', () => {
  it('names itself, so a caught error says which layer refused', () => {
    expect(new PublishError('nope').name).toBe('PublishError');
  });
});
