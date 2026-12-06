import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createDirectDocSyncServer, privateIpv4, packageProof, BUNDLE_FORMAT } = require('../native/windows/direct-doc-sync-server.cjs');

function exchange(port, payload) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.end(`${JSON.stringify(payload)}\n`));
    socket.on('data', chunk => { raw += chunk; });
    socket.on('end', () => {
      try { resolve(JSON.parse(raw.trim())); } catch (error) { reject(error); }
    });
    socket.on('error', reject);
  });
}

test('USB sync server accepts one private-network encrypted envelope and returns only the approved response', async () => {
  assert.equal(privateIpv4('192.168.42.1'), true);
  assert.equal(privateIpv4('8.8.8.8'), false);
  assert.equal(privateIpv4('169.254.1.2'), false);
  assert.equal(privateIpv4('010.0.0.4'), false, 'ambiguous leading-zero octets are refused');
  assert.equal(privateIpv4('10..0.4'), false, 'empty octets are refused');
  let calls = 0;
  let completed = 0;
  const server = createDirectDocSyncServer({
    allowLoopback: true,
    onComplete: () => { completed += 1; },
    onSnapshot: async envelope => { calls += 1; return { ...envelope, approved: true }; },
  });
  try {
    const { port } = await server.start('127.0.0.1');
    const request = { format: 'smartmaktab.direct-doc-sync.v1.encrypted', ciphertext: 'opaque' };
    assert.deepEqual(await exchange(port, request), { ...request, approved: true });
    assert.equal(completed, 1, 'completion callback runs after the response is flushed');
    assert.equal(server.used, true);
    assert.deepEqual(await exchange(port, request), { ok: false, reason: 'session_used' });
    assert.equal(calls, 1, 'second request never reaches the document handler');
  } finally { await server.stop(); }
});

test('an accepted request timeout notifies completion so Windows can stop the one-shot listener', async () => {
  let complete;
  const done = new Promise(resolve => { complete = resolve; });
  let received;
  const requestReceived = new Promise(resolve => { received = resolve; });
  const server = createDirectDocSyncServer({
    allowLoopback: true,
    timeoutMs: 80,
    onSnapshot: () => { received(); return new Promise(() => {}); },
    onComplete: complete,
  });
  try {
    const { port } = await server.start('127.0.0.1');
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.on('data', () => {});
    await new Promise((resolve, reject) => {
      socket.once('connect', () => socket.end('{"format":"smartmaktab.direct-doc-sync.v1.encrypted","ciphertext":"opaque"}\n', resolve));
      socket.once('error', reject);
    });
    await requestReceived;
    await Promise.race([done, new Promise((_, reject) => setTimeout(() => reject(new Error('completion timeout')), 1000))]);
    socket.destroy();
  } finally { await server.stop(); }
});

test('USB sync server rejects plaintext, oversized frames and non-private listener addresses', async () => {
  const server = createDirectDocSyncServer({ allowLoopback: true, maxFrameBytes: 80, onSnapshot: async () => ({ ok: true }) });
  try {
    const { port } = await server.start('127.0.0.1');
    assert.deepEqual(await exchange(port, { format: 'plain' }), { ok: false, reason: 'invalid_envelope' });
    const tooLarge = await exchange(port, { format: 'smartmaktab.direct-doc-sync.v1.encrypted', ciphertext: 'x'.repeat(200) });
    assert.deepEqual(tooLarge, { ok: false, reason: 'too_large' });
  } finally { await server.stop(); }
  const unavailable = createDirectDocSyncServer({ onSnapshot: async () => ({}) });
  assert.throws(() => unavailable.start('8.8.8.8'), /private IPv4/);
  await unavailable.stop();
});

test('signed offline package streams to private temporary files only with the QR-session proof and exact digests', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sm-direct-bundle-test-'));
  const secret = 'ABC-234-DEF';
  const archive = Buffer.from('zip-content-for-test');
  const signature = Buffer.from('{"signature":"test"}');
  const packageMeta = {
    archiveName: 'SmartMaktab-1.2.3-Web.zip', archiveSize: archive.length,
    archiveSha256: crypto.createHash('sha256').update(archive).digest('hex'),
    signatureName: 'SmartMaktab-1.2.3-Web.sig', signatureSize: signature.length,
    signatureSha256: crypto.createHash('sha256').update(signature).digest('hex'),
  };
  packageMeta.proof = packageProof(secret, packageMeta);
  let received = 0;
  const server = createDirectDocSyncServer({
    allowLoopback: true, packageTransferCode: secret, tempRoot: root,
    onSnapshot: async value => value,
    onBundle: async bundle => {
      received += 1;
      assert.equal(bundle.envelope.ciphertext, 'opaque-docs');
      assert.deepEqual(await readFile(bundle.package.archivePath), archive);
      assert.deepEqual(await readFile(bundle.package.signaturePath), signature);
      assert.equal(bundle.package.version, '1.2.3');
      return { ok: true, staged: true };
    },
  });
  try {
    const { port } = await server.start('127.0.0.1');
    const header = { format: BUNDLE_FORMAT, documents: { format: 'smartmaktab.direct-doc-sync.v1.encrypted', ciphertext: 'opaque-docs' }, offlinePackage: packageMeta };
    const response = await new Promise((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      let raw = '';
      socket.setEncoding('utf8'); socket.on('data', chunk => { raw += chunk; });
      socket.once('connect', () => socket.end(Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), archive, signature])));
      socket.on('end', () => { try { resolve(JSON.parse(raw.trim())); } catch (error) { reject(error); } });
      socket.on('error', reject);
    });
    assert.deepEqual(response, { ok: true, staged: true });
    assert.equal(received, 1);
    assert.equal(server.used, true);
  } finally {
    await server.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test('offline package frame rejects tampered proof and mismatched bytes before calling the importer', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sm-direct-bundle-denied-'));
  const archive = Buffer.from('x'), signature = Buffer.from('y');
  const meta = { archiveName: 'SmartMaktab-1.2.3-Web.zip', archiveSize: 1,
    archiveSha256: crypto.createHash('sha256').update(archive).digest('hex'),
    signatureName: 'SmartMaktab-1.2.3-Web.sig', signatureSize: 1,
    signatureSha256: crypto.createHash('sha256').update(signature).digest('hex'), proof: '0'.repeat(64) };
  let called = false;
  const server = createDirectDocSyncServer({ allowLoopback: true, packageTransferCode: 'ABC-234-DEF', tempRoot: root,
    onSnapshot: async value => value, onBundle: async () => { called = true; return { ok: true }; } });
  try {
    const { port } = await server.start('127.0.0.1');
    const header = { format: BUNDLE_FORMAT, documents: { format: 'smartmaktab.direct-doc-sync.v1.encrypted', ciphertext: 'opaque' }, offlinePackage: meta };
    const response = await exchange(port, header);
    assert.deepEqual(response, { ok: false, reason: 'invalid_package_proof' });
    meta.proof = packageProof('ABC-234-DEF', meta);
    const validHeader = { ...header, offlinePackage: meta };
    const digestMismatch = await new Promise((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port }); let raw = '';
      socket.setEncoding('utf8'); socket.on('data', chunk => { raw += chunk; });
      socket.once('connect', () => socket.end(Buffer.concat([Buffer.from(JSON.stringify(validHeader) + '\n'), Buffer.from('wz')])));
      socket.on('end', () => { try { resolve(JSON.parse(raw.trim())); } catch (error) { reject(error); } }); socket.on('error', reject);
    });
    assert.deepEqual(digestMismatch, { ok: false, reason: 'rejected' });
    assert.equal(called, false);
  } finally { await server.stop(); await rm(root, { recursive: true, force: true }); }
});
