import { readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';

import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { PublishedArtifact } from '@oracle/schema';

/**
 * Publish dataset artifacts to IPFS and point an IPNS name at them.
 *
 * Filebase pins to IPFS through an S3-compatible API: uploading an object returns its content
 * identifier in object metadata, already pinned. An IPNS name is then updated to point at that
 * CID, so consumers hold one stable address that always resolves to the current dataset rather
 * than a CID that changes on every publish.
 *
 * Two credentials, two auth schemes, and they are not interchangeable — this cost an hour to
 * discover, so it is written down here:
 *
 *   - The **S3 API** uses the access key and secret as ordinary AWS credentials (SigV4).
 *   - The **IPNS API** uses `Authorization: Bearer base64(key:secret)`. Basic auth with the same
 *     pair returns `401 ERR_INVALID_TOKEN`, which reads like a wrong key rather than a wrong
 *     scheme.
 */

const S3_ENDPOINT = 'https://s3.filebase.com';
const NAMES_API = 'https://api.filebase.io/v1/names';
const GATEWAY = 'https://ipfs.filebase.io/ipns';
const IPFS_GATEWAY = 'https://ipfs.filebase.io/ipfs';

export interface FilebaseCredentials {
  apiKey: string;
  secretKey: string;
  bucket: string;
}

export class PublishError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'PublishError';
  }
}

/** Read credentials from the environment. Never logged, never written to an artifact. */
export function credentialsFromEnv(): FilebaseCredentials | null {
  const apiKey = process.env['FILEBASE_API_KEY'];
  const secretKey = process.env['FILEBASE_SECRET_KEY'];
  const bucket = process.env['FILEBASE_BUCKET_NAME'];

  if (
    apiKey === undefined ||
    secretKey === undefined ||
    bucket === undefined ||
    apiKey === '' ||
    secretKey === '' ||
    bucket === ''
  ) {
    return null;
  }
  return { apiKey, secretKey, bucket };
}

const bearer = (credentials: FilebaseCredentials): string =>
  `Bearer ${Buffer.from(`${credentials.apiKey}:${credentials.secretKey}`).toString('base64')}`;

function s3Client(credentials: FilebaseCredentials): S3Client {
  return new S3Client({
    endpoint: S3_ENDPOINT,
    // Filebase is not region-partitioned, but the SigV4 signer requires a region to sign with.
    region: 'us-east-1',
    credentials: {
      accessKeyId: credentials.apiKey,
      secretAccessKey: credentials.secretKey,
    },
    forcePathStyle: true,
  });
}

export interface UploadResult {
  key: string;
  cid: string;
  bytes: number;
}

/**
 * Upload one artifact and return the CID Filebase assigned it.
 *
 * The CID arrives in object metadata rather than the PUT response, so a HEAD follows the upload.
 * That round trip is also the confirmation that pinning actually happened — a successful PUT
 * alone does not guarantee the object reached IPFS.
 */
export async function uploadArtifact(
  credentials: FilebaseCredentials,
  filePath: string,
  key: string,
): Promise<UploadResult> {
  const client = s3Client(credentials);
  const body = await readFile(filePath);
  const { size } = await stat(filePath);

  await client.send(
    new PutObjectCommand({
      Bucket: credentials.bucket,
      Key: key,
      Body: body,
      ContentType: key.endsWith('.parquet') ? 'application/vnd.apache.parquet' : 'application/json',
    }),
  );

  const head = await client.send(new HeadObjectCommand({ Bucket: credentials.bucket, Key: key }));

  const cid = head.Metadata?.['cid'];
  if (cid === undefined || cid === '') {
    throw new PublishError(`Filebase returned no CID for ${key}; the object may not be pinned.`);
  }

  return { key, cid, bytes: size };
}

/**
 * A Filebase IPNS record.
 *
 * The public key is returned as `network_key`, not `name` — the field that would look like the
 * name is the caller's own label. Reading the wrong one yields "created but no name returned"
 * against a record that was created perfectly well.
 */
interface IpnsName {
  label: string;
  network_key: string;
  cid?: string;
  sequence?: number;
}

async function namesRequest(
  credentials: FilebaseCredentials,
  init: RequestInit & { pathSuffix?: string },
): Promise<unknown> {
  const { pathSuffix = '', ...rest } = init;
  const response = await fetch(`${NAMES_API}${pathSuffix}`, {
    ...rest,
    headers: {
      // Bearer of the base64 pair — see the note at the top of this file.
      authorization: bearer(credentials),
      'content-type': 'application/json',
      ...rest.headers,
    },
  });

  const text = await response.text();
  if (!response.ok) {
    throw new PublishError(`IPNS API ${response.status}: ${text}`, response.status);
  }
  return text === '' ? null : (JSON.parse(text) as unknown);
}

/**
 * Return the IPNS name for a label, creating it if it does not exist.
 *
 * Labels are never reused across datasets. An IPNS name is a stable public address, and
 * repointing one that consumers already resolve would silently swap the dataset underneath them.
 */
export async function ensureIpnsName(
  credentials: FilebaseCredentials,
  label: string,
  cid: string,
): Promise<string | null> {
  const existing = (await namesRequest(credentials, { method: 'GET' })) as IpnsName[] | null;
  const match = existing?.find((entry) => entry.label === label);

  if (match !== undefined) {
    await namesRequest(credentials, {
      method: 'PUT',
      pathSuffix: `/${encodeURIComponent(label)}`,
      body: JSON.stringify({ cid }),
    });
    return match.network_key;
  }

  try {
    const created = (await namesRequest(credentials, {
      method: 'POST',
      body: JSON.stringify({ label, cid, enabled: true }),
    })) as IpnsName | null;

    if (created?.network_key === undefined) {
      throw new PublishError(`IPNS name "${label}" was created but no key was returned.`);
    }
    return created.network_key;
  } catch (error) {
    // Filebase caps IPNS names per plan. Running out is not a publish failure: the artifact is
    // already pinned and reachable by its CID. Only mutability is lost, and a CID is arguably the
    // more honest reference for an artifact that is republished rather than mutated in place.
    if (error instanceof PublishError && error.message.includes('ERR_TOO_MANY_NAMES')) {
      return null;
    }
    throw error;
  }
}

export interface PublishPlanItem {
  artifact: PublishedArtifact['artifact'];
  filePath: string;
  objectKey: string;
  ipnsLabel: string;
}

/** What a publish would do, resolved from a data directory. */
export function publishPlan(dataDir: string, county = 'chester'): PublishPlanItem[] {
  const tables = path.join(dataDir, 'query-tables', county);

  return [
    {
      artifact: 'query-table',
      filePath: path.join(tables, 'query-table.parquet'),
      objectKey: `query-tables/${county}/query-table.parquet`,
      ipnsLabel: `oracle-query-table-${county}`,
    },
    {
      artifact: 'permit-table',
      filePath: path.join(tables, 'permit-table.parquet'),
      objectKey: `query-tables/${county}/permit-table.parquet`,
      ipnsLabel: `oracle-permit-table-${county}`,
    },
    {
      artifact: 'business-table',
      filePath: path.join(tables, 'business-table.parquet'),
      objectKey: `query-tables/${county}/business-table.parquet`,
      ipnsLabel: `oracle-business-table-${county}`,
    },
    {
      artifact: 'dataset-coverage',
      filePath: path.join(dataDir, 'dataset-coverage.json'),
      objectKey: `.dataset-coverage/${county}/dataset-coverage.json`,
      ipnsLabel: `oracle-dataset-coverage-${county}`,
    },
  ];
}

export interface PublishOptions {
  dataDir: string;
  county?: string;
  /** When true, resolve and validate the plan without uploading anything. */
  dryRun: boolean;
}

export interface PublishOutcome {
  dryRun: boolean;
  published: PublishedArtifact[];
  skipped: { artifact: string; reason: string }[];
}

/**
 * Execute a publish.
 *
 * Defaults to a dry run. Pushing a dataset to IPFS is irreversible — content-addressed data
 * cannot be unpublished once it propagates — so the destructive direction requires saying so
 * explicitly rather than being the default.
 */
export async function publishArtifacts(
  credentials: FilebaseCredentials,
  options: PublishOptions,
): Promise<PublishOutcome> {
  const county = options.county ?? 'chester';
  const plan = publishPlan(options.dataDir, county);
  const published: PublishedArtifact[] = [];
  const skipped: { artifact: string; reason: string }[] = [];

  for (const item of plan) {
    const size = await stat(item.filePath).then(
      (s) => s.size,
      () => null,
    );

    if (size === null) {
      skipped.push({ artifact: item.artifact, reason: `${item.filePath} does not exist` });
      continue;
    }

    if (options.dryRun) {
      published.push({
        artifact: item.artifact,
        cid: '(dry-run)',
        ipnsName: `(dry-run) ${item.ipnsLabel}`,
        gatewayUrl: `${GATEWAY}/(dry-run)`,
        bytes: size,
        publishedAt: new Date().toISOString(),
      });
      continue;
    }

    const upload = await uploadArtifact(credentials, item.filePath, item.objectKey);
    const ipnsName = await ensureIpnsName(credentials, item.ipnsLabel, upload.cid);

    if (ipnsName === null) {
      skipped.push({
        artifact: `${item.artifact} (IPNS only)`,
        reason:
          'IPNS name quota reached on this Filebase plan; the artifact is pinned and served by CID.',
      });
    }

    published.push({
      artifact: item.artifact,
      cid: upload.cid,
      // Fall back to the immutable CID address when no mutable name is available.
      ipnsName: ipnsName ?? `ipfs:${upload.cid}`,
      gatewayUrl: ipnsName === null ? `${IPFS_GATEWAY}/${upload.cid}` : `${GATEWAY}/${ipnsName}`,
      bytes: upload.bytes,
      publishedAt: new Date().toISOString(),
    });
  }

  return { dryRun: options.dryRun, published, skipped };
}
