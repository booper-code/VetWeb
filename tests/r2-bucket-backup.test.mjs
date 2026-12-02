import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm, stat, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  backupR2Bucket,
  createS3Client,
  verifyR2BucketBackup
} from '../scripts/backup-r2-bucket.mjs';

const bucket = 'vetcloudpro-images';
const credentials = { accessKeyId: 'fixture-access-key', secretAccessKey: 'fixture-secret-key' };
const object = (key, body, contentType = 'application/octet-stream', metadata = {}) => ({
  key,
  body,
  contentType,
  metadata,
  etag: createHash('md5').update(body).digest('hex'),
  lastModified: new Date('2026-12-02T05:04:54Z')
});
const newDirectory = async () => join(await mkdtemp(join(tmpdir(), 'vetweb-r2-bucket-')), 'backup');

test('rejects plaintext non-local endpoints', () => {
  assert.throws(
    () => createS3Client({ endpoint: 'http://r2.example', credentials }),
    /HTTPS/
  );
});

const xml = value => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;');

async function mockS3(objects, { pageSize = 2, failKey } = {}) {
  const requests = { lists: [], gets: [] };
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://fixture.invalid');
      const path = decodeURIComponent(url.pathname);
      const key = path === `/${bucket}` ? '' : path.startsWith(`/${bucket}/`)
        ? path.slice(bucket.length + 2) : null;

      if (request.method === 'GET' && key !== null && !key) {
        const token = url.searchParams.get('continuation-token');
        const start = token ? Number(token) : 0;
        if (!Number.isSafeInteger(start) || start < 0) throw new Error('Invalid fixture continuation token.');
        const page = objects.slice(start, start + pageSize);
        const next = start + pageSize;
        const truncated = next < objects.length;
        const encode = url.searchParams.get('encoding-type') === 'url'
          ? encodeURIComponent : value => value;
        requests.lists.push({ token, maxKeys: url.searchParams.get('max-keys') });
        response.writeHead(200, { 'content-type': 'application/xml' });
        response.end(`<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
<Name>${bucket}</Name><Prefix></Prefix><KeyCount>${page.length}</KeyCount>
<MaxKeys>${pageSize}</MaxKeys><IsTruncated>${truncated}</IsTruncated>
${truncated ? `<NextContinuationToken>${next}</NextContinuationToken>` : ''}
${page.map(item => `<Contents><Key>${xml(encode(item.key))}</Key>
<LastModified>${item.lastModified.toISOString()}</LastModified>
<ETag>"${item.etag}"</ETag><Size>${item.body.length}</Size>
<StorageClass>STANDARD</StorageClass></Contents>`).join('')}
</ListBucketResult>`);
        return;
      }

      if (request.method === 'GET' && key !== null) {
        requests.gets.push(key);
        const item = objects.find(candidate => candidate.key === key);
        if (!item) {
          response.writeHead(404);
          response.end();
          return;
        }
        if (item.key === failKey) {
          response.writeHead(500);
          response.end();
          return;
        }
        const headers = {
          'content-type': item.contentType,
          'content-length': String(item.body.length),
          etag: `"${item.etag}"`,
          'last-modified': item.lastModified.toUTCString()
        };
        for (const [name, value] of Object.entries(item.metadata)) {
          headers[`x-amz-meta-${name}`] = value;
        }
        response.writeHead(200, headers);
        response.end(item.body);
        return;
      }

      response.writeHead(405);
      response.end();
    } catch {
      response.writeHead(500);
      response.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  return {
    endpoint,
    requests,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

test('backs up every page, orphan, and Windows-colliding key with original keys and metadata', async t => {
  const objects = [
    object('clinics/A/patients/p1/image.jpg', Buffer.from([1, 2, 3]), 'image/jpeg', { owner: 'fictional' }),
    object('clinics/a/patients/p1/image.jpg', Buffer.from([4, 5])),
    object('orphan:old', Buffer.alloc(0), 'application/octet-stream'),
    object('CON', Buffer.from('reserved Windows name')),
    object('trailing.', Buffer.from('trailing dot')),
    object('back\\slash', Buffer.from('backslash')),
    object('unicode-\u96ea.jpg', Buffer.from('unicode'))
  ].sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  const mock = await mockS3(objects, { pageSize: 2 });
  const client = createS3Client({ endpoint: mock.endpoint, credentials });
  const directory = await newDirectory();
  t.after(async () => {
    client.destroy();
    await mock.close();
    await rm(dirname(directory), { recursive: true, force: true });
  });

  const result = await backupR2Bucket({
    client,
    bucket,
    directory,
    endpoint: mock.endpoint,
    region: 'auto'
  });
  assert.deepEqual(result, {
    objectCount: objects.length,
    totalBytes: objects.reduce((sum, item) => sum + item.body.length, 0)
  });
  assert.ok(mock.requests.lists.length >= Math.ceil(objects.length / 2));
  assert.ok(mock.requests.lists.some(request => request.token));

  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  assert.equal(manifest.format, 'vetcloudpro-r2-bucket-backup');
  assert.equal(manifest.complete, true);
  assert.equal(manifest.objectCount, objects.length);
  assert.equal(manifest.bucket, bucket);
  assert.deepEqual(manifest.objects.map(item => item.key), objects.map(item => item.key));
  assert.deepEqual(manifest.objects.map(item => item.filename),
    objects.map((_, index) => `${String(index).padStart(9, '0')}.bin`));
  const image = manifest.objects.find(item => item.key === 'clinics/A/patients/p1/image.jpg');
  assert.deepEqual(image.metadata, { owner: 'fictional' });
  assert.equal(image.contentType, 'image/jpeg');
  assert.equal(manifest.objects.find(item => item.key === 'orphan:old').bytes, 0);
  assert.ok(manifest.objects.every(item => item.sha256 === createHash('sha256').update(
    objects.find(candidate => candidate.key === item.key).body
  ).digest('hex')));

  assert.deepEqual(await verifyR2BucketBackup(directory), result);
  await assert.rejects(access(join(directory, 'INCOMPLETE')));
  await assert.rejects(stat(join(directory, objects[0].key)), { code: 'ENOENT' });
});

test('verification rejects tampered bytes and manifest path traversal', async t => {
  const objects = [object('clinics/test/one.jpg', Buffer.from('fixture'))];
  const mock = await mockS3(objects);
  const client = createS3Client({ endpoint: mock.endpoint, credentials });
  const directory = await newDirectory();
  t.after(async () => {
    client.destroy();
    await mock.close();
    await rm(dirname(directory), { recursive: true, force: true });
  });
  await backupR2Bucket({ client, bucket, directory, endpoint: mock.endpoint });
  await writeFile(join(directory, '000000000.bin'), Buffer.from('tamper!'));
  await assert.rejects(verifyR2BucketBackup(directory), /Integrity check failed/);

  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  manifest.objects[0].filename = '../escape.bin';
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(verifyR2BucketBackup(directory), /Invalid backup manifest/);
});

test('a failed download leaves an incomplete marker and no usable manifest', async t => {
  const objects = [object('clinics/test/one.jpg', Buffer.from('fixture'))];
  const mock = await mockS3(objects, { failKey: objects[0].key });
  const client = createS3Client({ endpoint: mock.endpoint, credentials });
  const directory = await newDirectory();
  t.after(async () => {
    client.destroy();
    await mock.close();
    await rm(dirname(directory), { recursive: true, force: true });
  });
  await assert.rejects(backupR2Bucket({ client, bucket, directory, endpoint: mock.endpoint }));
  assert.match(await readFile(join(directory, 'INCOMPLETE'), 'utf8'), /Do not use/);
  await assert.rejects(readFile(join(directory, 'manifest.json')), { code: 'ENOENT' });
});

test('never overwrites an existing backup directory', async t => {
  const objects = [object('clinics/test/one.jpg', Buffer.from('fixture'))];
  const mock = await mockS3(objects);
  const client = createS3Client({ endpoint: mock.endpoint, credentials });
  const directory = await newDirectory();
  t.after(async () => {
    client.destroy();
    await mock.close();
    await rm(dirname(directory), { recursive: true, force: true });
  });
  await backupR2Bucket({ client, bucket, directory, endpoint: mock.endpoint });
  await assert.rejects(
    backupR2Bucket({ client, bucket, directory, endpoint: mock.endpoint }),
    { code: 'EEXIST' }
  );
});
