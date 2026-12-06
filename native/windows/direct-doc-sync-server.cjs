'use strict';
// One-shot local TCP courier for encrypted, scope-bound document-sync envelopes.
// The server never decrypts document payloads; the renderer and Android WebView do that
// with the one-time code shown by the PC and entered on the phone.
const net = require('node:net');
const os = require('node:os');
const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const MAX_WAIT_MS = 120_000;

function privateIpv4(address) {
  const text = String(address || '');
  const rawParts = text.split('.');
  if (rawParts.length !== 4 || rawParts.some(part => !/^(?:0|[1-9]\d{0,2})$/.test(part))) return false;
  const parts = rawParts.map(Number);
  if (parts.some(part => part > 255)) return false;
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function listPrivateIpv4() {
  const result = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal || !privateIpv4(entry.address)) continue;
      result.push({ name, address: entry.address, netmask: entry.netmask || '' });
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name) || a.address.localeCompare(b.address));
}

function createDirectDocSyncServer({ onSnapshot, onComplete = null, maxFrameBytes = MAX_FRAME_BYTES, timeoutMs = MAX_WAIT_MS, allowLoopback = false } = {}) {
  if (typeof onSnapshot !== 'function') throw new Error('onSnapshot callback required');
  let server = null;
  const sockets = new Set();
  let used = false;
  let active = false;
  let stopped = false;

  function start(host, port = 0) {
    if (server || stopped || !(privateIpv4(host) || (allowLoopback && host === '127.0.0.1'))) throw new Error('A private IPv4 interface is required');
    server = net.createServer({ allowHalfOpen: true }, socket => {
      sockets.add(socket);
      let finished = false;
      let completionNotified = false;
      const notifyComplete = () => {
        if (completionNotified || !used || typeof onComplete !== 'function') return;
        completionNotified = true;
        onComplete();
      };
      socket.once('close', () => {
        sockets.delete(socket);
        if (used && !finished) { finished = true; notifyComplete(); }
      });
      socket.setTimeout(timeoutMs);
      const remote = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
      if (!(privateIpv4(remote) || (allowLoopback && remote === '127.0.0.1')) || used || active) {
        socket.end(JSON.stringify({ ok: false, reason: (used || active) ? 'session_used' : 'private_network_only' }) + '\n');
        return;
      }
      active = true;
      let chunks = [];
      let total = 0;
      let frameReceived = false;
      const fail = reason => {
        if (finished) return;
        finished = true;
        if (!used) active = false;
        socket.end(JSON.stringify({ ok: false, reason }) + '\n', notifyComplete);
      };
      socket.on('timeout', () => fail('timeout'));
      socket.on('error', () => { if (used) notifyComplete(); finished = true; });
      socket.on('data', chunk => {
        if (finished) return;
        total += chunk.length;
        if (total > maxFrameBytes) return fail('too_large');
        const index = chunk.indexOf(0x0a);
        if (index < 0) { chunks.push(chunk); return; }
        chunks.push(chunk.subarray(0, index));
        const trailing = chunk.subarray(index + 1);
        if (trailing.length) return fail('invalid_frame');
        const bytes = Buffer.concat(chunks, total - 1);
        chunks = [];
        frameReceived = true;
        let envelope;
        try { envelope = JSON.parse(bytes.toString('utf8')); }
        catch { return fail('invalid_json'); }
        if (!envelope || envelope.format !== 'smartmaktab.direct-doc-sync.v1.encrypted' || typeof envelope.ciphertext !== 'string') {
          return fail('invalid_envelope');
        }
        used = true;
        Promise.resolve().then(() => onSnapshot(envelope)).then(answer => {
          if (finished) return;
          let payload;
          try { payload = Buffer.from(JSON.stringify(answer) + '\n', 'utf8'); }
          catch { return fail('invalid_response'); }
          if (payload.length > maxFrameBytes) return fail('too_large');
          finished = true;
          socket.end(payload, () => { if (typeof onComplete === 'function') onComplete(); });
        }).catch(() => fail('rejected'));
      });
      socket.on('end', () => {
        if (!finished && !frameReceived) fail('incomplete_frame');
      });
    });
    return new Promise((resolve, reject) => {
      const onError = error => { server?.close(); server = null; reject(error); };
      server.once('error', onError);
      server.listen({ host, port, exclusive: true }, () => {
        server.removeListener('error', onError);
        const address = server.address();
        resolve({ host, port: address.port });
      });
    });
  }

  function stop({ drain = false } = {}) {
    stopped = true;
    if (!server) return Promise.resolve();
    const current = server;
    server = null;
    if (!drain) for (const socket of sockets) socket.destroy();
    return new Promise(resolve => current.close(() => resolve()));
  }

  return Object.freeze({ start, stop, get used() { return used; } });
}

module.exports = { createDirectDocSyncServer, listPrivateIpv4, privateIpv4, MAX_FRAME_BYTES, MAX_WAIT_MS };
