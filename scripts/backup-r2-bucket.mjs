#!/usr/bin/env node
/**
 * Full-bucket R2 backup through the S3-compatible API.
 * This complements, but does not replace, the referenced-image backup:
 * it lists every object (including orphans), downloads every byte, and keeps
 * the original keys in manifest.json.
 *
 * Defaults to a plan. Use --apply to download into a new directory.
 * Use --verify to check a completed backup offline.
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { readFile, writeFile, mkdir, lstat, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { S3Client, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';

const FORMAT = 'vetcloudpro-r2-bucket-backup';
const VERSION = 1;
const MANIFEST = 'manifest.json';
const INCOMPLETE = 'INCOMPLETE';
const FILENAME = /^\d{9}\.bin$/;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function createS3Client({ endpoint, region = 'auto', credentials }) {
  if (!endpoint) throw new Error('An S3-compatible endpoint is required.');
  const parsed = new URL(endpoint);
  if (parsed.username || parsed.password) throw new Error('Endpoint credentials are not allowed.');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !local) {
    throw new Error('Use an HTTPS S3-compatible endpoint; plain HTTP is allowed only for local fixtures.');
  }
  return new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    ...(credentials ? { credentials } : {})
  });
}

export async function listAllObjects({ client, bucket }) {
  if (!bucket) throw new Error('A bucket name is required.');
  const objects = [];
  const seenKeys = new Set();
  const seenTokens = new Set();
  let continuationToken;

  do {
    const page = await client.send(new ListObjectsV2Command({
      Bucket: bucket,
      MaxKeys: 1000,
      ...(continuationToken ? { ContinuationToken: continuationToken } : {})
    }));

    for (const object of page.Contents ?? []) {
      if (!object.Key) throw new Error('S3 listing returned an object without a key.');
      if (seenKeys.has(object.Key)) throw new Error(`S3 listing returned a duplicate key: ${object.Key}`);
      seenKeys.add(object.Key);
      objects.push(object);
    }

    if (page.IsTruncated && !page.NextContinuationToken) {
      throw new Error('S3 listing was truncated without a continuation token.');
    }
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    if (continuationToken) {
      if (seenTokens.has(continuationToken)) throw new Error('S3 listing repeated a continuation token.');
      seenTokens.add(continuationToken);
    }
  } while (continuationToken);

  // Stable order keeps manifests comparable across runs.
  objects.sort((left, right) => left.Key < right.Key ? -1 : left.Key > right.Key ? 1 : 0);
  return objects;
}

function timestamp(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function downloadObject({ client, bucket, object, directory, filename }) {
  const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: object.Key }));
  if (!response.Body) throw new Error(`Object has no body: ${object.Key}`);

  const hash = createHash('sha256');
  let bytes = 0;
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      hash.update(chunk);
      callback(null, chunk);
    }
  });

  await pipeline(
    response.Body,
    meter,
    createWriteStream(join(directory, filename), { flags: 'wx', mode: 0o600 })
  );

  const listedBytes = Number(object.Size);
  if (!Number.isSafeInteger(listedBytes) || listedBytes < 0) {
    throw new Error(`Object has an invalid listed size: ${object.Key}`);
  }
  if (bytes !== listedBytes) throw new Error(`Downloaded byte count did not match the listing: ${object.Key}`);
  if (response.ContentLength !== undefined && Number(response.ContentLength) !== bytes) {
    throw new Error(`Downloaded content length did not match the response: ${object.Key}`);
  }

  return {
    key: object.Key,
    filename,
    bytes,
    sha256: hash.digest('hex'),
    contentType: response.ContentType ?? null,
    etag: response.ETag ?? object.ETag ?? null,
    lastModified: timestamp(object.LastModified),
    metadata: response.Metadata ?? {}
  };
}

export async function backupR2Bucket({ client, bucket, directory, endpoint, region = 'auto' }) {
  if (!bucket || !directory) throw new Error('Bucket and output directory are required.');
  const objects = await listAllObjects({ client, bucket });
  await mkdir(directory, { mode: 0o700 });
  await writeFile(join(directory, INCOMPLETE),
    'Do not use until manifest verification succeeds.\n', { flag: 'wx', mode: 0o600 });

  const manifest = {
    format: FORMAT,
    version: VERSION,
    bucket,
    endpoint,
    region,
    createdAt: new Date().toISOString(),
    complete: false,
    objectCount: objects.length,
    totalBytes: 0,
    objects: []
  };

  for (const [index, object] of objects.entries()) {
    const filename = `${String(index).padStart(9, '0')}.bin`;
    manifest.objects.push(await downloadObject({
      client, bucket, object, directory, filename
    }));
    manifest.totalBytes += manifest.objects.at(-1).bytes;
  }

  manifest.complete = true;
  await writeFile(join(directory, MANIFEST), JSON.stringify(manifest, null, 2),
    { flag: 'wx', mode: 0o600 });
  await verifyR2BucketBackup(directory);
  await unlink(join(directory, INCOMPLETE));
  return { objectCount: manifest.objectCount, totalBytes: manifest.totalBytes };
}

export async function verifyR2BucketBackup(directory) {
  if (!(await lstat(directory)).isDirectory()) throw new Error('Backup directory must not be a symlink.');
  const manifestPath = join(directory, MANIFEST);
  const manifestStat = await lstat(manifestPath);
  if (!manifestStat.isFile()) throw new Error('Manifest must be a regular file.');

  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.format !== FORMAT || manifest.version !== VERSION || !manifest.complete ||
      !Array.isArray(manifest.objects) || typeof manifest.bucket !== 'string' ||
      !Number.isSafeInteger(manifest.objectCount) || !Number.isSafeInteger(manifest.totalBytes)) {
    throw new Error('Incomplete backup.');
  }
  if (manifest.objects.length !== manifest.objectCount) throw new Error('Invalid backup manifest.');

  const seenKeys = new Set();
  const seenFiles = new Set();
  let totalBytes = 0;
  for (const object of manifest.objects) {
    if (typeof object.key !== 'string' || !object.key || seenKeys.has(object.key) ||
        typeof object.filename !== 'string' || !FILENAME.test(object.filename) ||
        seenFiles.has(object.filename) || !Number.isSafeInteger(object.bytes) || object.bytes < 0 ||
        typeof object.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(object.sha256)) {
      throw new Error('Invalid backup manifest.');
    }
    seenKeys.add(object.key);
    seenFiles.add(object.filename);

    const path = join(directory, object.filename);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size !== object.bytes) throw new Error(`Invalid object file: ${object.filename}`);
    if (sha256(await readFile(path)) !== object.sha256) {
      throw new Error(`Integrity check failed for ${object.key}`);
    }
    totalBytes += object.bytes;
  }
  if (totalBytes !== manifest.totalBytes) throw new Error('Total byte count did not match the manifest.');
  return { objectCount: manifest.objectCount, totalBytes };
}

function readArgs(argv) {
  const args = [...argv];
  if (args[0] === '--verify') {
    if (args.length !== 2) throw new Error('Usage: backup-r2-bucket.mjs --verify DIRECTORY');
    return { verify: resolve(args[1]) };
  }

  const values = {};
  let apply = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--apply') {
      apply = true;
    } else if (['--bucket', '--endpoint', '--region', '--output'].includes(arg)) {
      const value = args[index + 1];
      if (!value) throw new Error(`Missing value for ${arg}.`);
      values[arg.slice(2)] = value;
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!values.bucket || !values.endpoint) {
    throw new Error('Usage: backup-r2-bucket.mjs --bucket BUCKET --endpoint URL [--region auto] [--output NEW_DIRECTORY --apply]');
  }
  if (apply && !values.output) throw new Error('--output is required with --apply.');
  return { ...values, apply };
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  if (args.verify) {
    console.log(JSON.stringify(await verifyR2BucketBackup(args.verify)));
    return;
  }

  const client = createS3Client({ endpoint: args.endpoint, region: args.region ?? 'auto' });
  const objects = await listAllObjects({ client, bucket: args.bucket });
  const totalBytes = objects.reduce((sum, object) => sum + Number(object.Size ?? 0), 0);
  if (!args.apply) {
    console.log(JSON.stringify({
      dryRun: true,
      bucket: args.bucket,
      objectCount: objects.length,
      totalBytes,
      scope: 'all objects, including orphans'
    }));
    return;
  }

  console.log(JSON.stringify(await backupR2Bucket({
    client,
    bucket: args.bucket,
    directory: resolve(args.output),
    endpoint: args.endpoint,
    region: args.region ?? 'auto'
  })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    console.error('R2 bucket backup failed. Check credentials, endpoint, bucket, output path and the incomplete marker; no source objects were changed.');
    process.exitCode = 1;
  });
}
