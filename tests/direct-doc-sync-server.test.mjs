import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createDirectDocSyncServer, privateIpv4 } = require('../native/windows/direct-doc-sync-server.cjs');

function exchange(port, payload) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(`${JSON.stringify(payload)}\n`));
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
