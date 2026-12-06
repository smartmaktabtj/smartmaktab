'use strict';
// One-shot private-network courier for encrypted document snapshots and, when explicitly
// enabled by the QR session, a streamed signed offline package. Package bytes are never
// interpreted here; the main process stages them only through the pinned-signature verifier.
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');

const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 150 * 1024 * 1024;
const MAX_SIGNATURE_BYTES = 4096;
const MAX_HEADER_BYTES = 64 * 1024 * 1024;
const MAX_WAIT_MS = 120_000;
const DOC_FORMAT = 'smartmaktab.direct-doc-sync.v1.encrypted';
const BUNDLE_FORMAT = 'smartmaktab.direct-sync.bundle.v1';
const BUNDLE_PROOF_DOMAIN = 'SmartMaktab direct sync signed-package v1\0';
const VERSION = '(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})';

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

function normalizedTransferCode(value) {
  const clean = String(value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return /^[23456789A-KM-NP-Z]{9}$/.test(clean) ? clean : null;
}

function packageProofInput(pkg) {
  return [BUNDLE_FORMAT, pkg.archiveName, String(pkg.archiveSize), pkg.archiveSha256,
    pkg.signatureName, String(pkg.signatureSize), pkg.signatureSha256].join('\n');
}

function packageProof(code, pkg) {
  const normalized = normalizedTransferCode(code);
  if (!normalized) return null;
  const key = crypto.createHash('sha256').update(BUNDLE_PROOF_DOMAIN + normalized, 'utf8').digest();
  return crypto.createHmac('sha256', key).update(packageProofInput(pkg), 'utf8').digest('hex');
}

function validatePackageHeader(pkg, code) {
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error('invalid_package_header');
  const version = `(${VERSION})`;
  const archive = new RegExp(`^SmartMaktab-${version}-Web\.zip$`);
  const signature = new RegExp(`^SmartMaktab-${version}-Web\.sig$`);
  const am = archive.exec(pkg.archiveName || ''), sm = signature.exec(pkg.signatureName || '');
  if (!am || !sm || am[1] !== sm[1] ||
      !Number.isSafeInteger(pkg.archiveSize) || pkg.archiveSize < 1 || pkg.archiveSize > MAX_PACKAGE_BYTES ||
      !Number.isSafeInteger(pkg.signatureSize) || pkg.signatureSize < 1 || pkg.signatureSize > MAX_SIGNATURE_BYTES ||
      !/^[a-f0-9]{64}$/.test(pkg.archiveSha256 || '') || !/^[a-f0-9]{64}$/.test(pkg.signatureSha256 || '') ||
      !/^[a-f0-9]{64}$/.test(pkg.proof || '')) throw new Error('invalid_package_header');
  const expected = packageProof(code, pkg);
  if (!expected || !crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(pkg.proof, 'hex'))) throw new Error('invalid_package_proof');
  return { ...pkg, version: am[1] };
}

function createDirectDocSyncServer({ onSnapshot, onBundle = null, onComplete = null, maxFrameBytes = MAX_FRAME_BYTES,
  maxPackageBytes = MAX_PACKAGE_BYTES, timeoutMs = MAX_WAIT_MS, allowLoopback = false, packageTransferCode = '', tempRoot = os.tmpdir() } = {}) {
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
      let validRequest = false;
      let completionNotified = false;
      let mode = 'header';
      let headerChunks = [];
      let headerBytes = 0;
      let header = null;
      let packageMeta = null;
      let tempDir = null;
      let archiveHandle = null;
      let signatureHandle = null;
      let archiveHash = null;
      let signatureHash = null;
      let archiveWritten = 0;
      let signatureWritten = 0;
      let task = Promise.resolve();
      const notifyComplete = () => {
        if (completionNotified || !validRequest || typeof onComplete !== 'function') return;
        completionNotified = true;
        onComplete();
      };
      const cleanup = async () => {
        await Promise.all([archiveHandle?.close().catch(() => {}), signatureHandle?.close().catch(() => {})]);
        archiveHandle = null; signatureHandle = null;
        if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
        tempDir = null;
      };
      socket.once('close', () => {
        sockets.delete(socket);
        if (validRequest && !finished) { finished = true; void cleanup(); notifyComplete(); }
      });
      socket.setTimeout(timeoutMs);
      const remote = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
      if (!(privateIpv4(remote) || (allowLoopback && remote === '127.0.0.1')) || used || active) {
        socket.end(JSON.stringify({ ok: false, reason: (used || active) ? 'session_used' : 'private_network_only' }) + '\n');
        return;
      }
      active = true;
      const resetForRetry = () => { if (!used) active = false; };
      const fail = reason => {
        if (finished) return;
        finished = true;
        resetForRetry();
        void cleanup().finally(() => socket.end(JSON.stringify({ ok: false, reason }) + '\n', notifyComplete));
      };
      socket.on('timeout', () => fail('timeout'));
      socket.on('error', () => { if (validRequest) notifyComplete(); finished = true; void cleanup(); });

      async function writeExact(handle, buffer, position) {
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, position + offset);
          if (!bytesWritten) throw new Error('short_write');
          offset += bytesWritten;
        }
      }

      async function parseHeader(line, trailing) {
        let parsed;
        try { parsed = JSON.parse(line.toString('utf8')); } catch { throw new Error('invalid_json'); }
        if (parsed?.format === DOC_FORMAT && typeof parsed.ciphertext === 'string') {
          if (trailing.length) throw new Error('invalid_frame');
          header = parsed;
          mode = 'document';
          return;
        }
        if (parsed?.format !== BUNDLE_FORMAT || typeof parsed.documents !== 'object' || !parsed.documents ||
            parsed.documents.format !== DOC_FORMAT || typeof parsed.documents.ciphertext !== 'string' || typeof onBundle !== 'function') {
          throw new Error('invalid_envelope');
        }
        packageMeta = validatePackageHeader(parsed.offlinePackage, packageTransferCode);
        if (packageMeta.archiveSize > maxPackageBytes) throw new Error('package_too_large');
        header = parsed.documents;
        tempDir = await fs.mkdtemp(require('node:path').join(tempRoot, 'smartmaktab-sync-'));
        archiveHandle = await fs.open(path.join(tempDir, 'package.zip'), 'wx', 0o600);
        signatureHandle = await fs.open(path.join(tempDir, 'signature.sig'), 'wx', 0o600);
        archiveHash = crypto.createHash('sha256'); signatureHash = crypto.createHash('sha256');
        mode = 'package';
        if (trailing.length) await consumePackageBytes(trailing);
      }

      async function consumePackageBytes(chunk) {
        if (mode !== 'package') throw new Error('invalid_frame');
        let offset = 0;
        const totalExpected = packageMeta.archiveSize + packageMeta.signatureSize;
        if (archiveWritten + signatureWritten + chunk.length > totalExpected) throw new Error('invalid_frame');
        if (archiveWritten < packageMeta.archiveSize) {
          const count = Math.min(chunk.length, packageMeta.archiveSize - archiveWritten);
          const bytes = chunk.subarray(0, count);
          await writeExact(archiveHandle, bytes, archiveWritten);
          archiveHash.update(bytes); archiveWritten += count; offset += count;
        }
        if (offset < chunk.length) {
          const bytes = chunk.subarray(offset);
          await writeExact(signatureHandle, bytes, signatureWritten);
          signatureHash.update(bytes); signatureWritten += bytes.length;
        }
      }

      async function processChunk(chunk) {
        if (finished) return;
        if (mode === 'package') return consumePackageBytes(chunk);
        if (mode === 'document') throw new Error('invalid_frame');
        const newline = chunk.indexOf(0x0a);
        if (newline < 0) {
          headerChunks.push(chunk); headerBytes += chunk.length;
          if (headerBytes > Math.min(maxFrameBytes, MAX_HEADER_BYTES)) throw new Error('too_large');
          return;
        }
        headerChunks.push(chunk.subarray(0, newline)); headerBytes += newline;
        if (headerBytes > Math.min(maxFrameBytes, MAX_HEADER_BYTES)) throw new Error('too_large');
        const line = Buffer.concat(headerChunks, headerBytes); headerChunks = [];
        await parseHeader(line, chunk.subarray(newline + 1));
        if (mode === 'document') validRequest = true;
      }

      socket.on('data', chunk => {
        socket.pause();
        task = task.then(() => processChunk(chunk)).then(() => {
          if (!finished) socket.resume();
        }).catch(error => fail(['invalid_package_proof','invalid_envelope','invalid_json','invalid_frame'].includes(error?.message) ? error.message :
          error?.message === 'package_too_large' ? 'package_too_large' : error?.message === 'too_large' ? 'too_large' : 'invalid_frame'));
      });

      socket.on('end', () => {
        task = task.then(async () => {
          if (finished) return;
          if (mode === 'header') throw new Error('incomplete_frame');
          if (mode === 'document') {
            validRequest = true; used = true;
            return onSnapshot(header);
          }
          if (mode !== 'package' || archiveWritten !== packageMeta.archiveSize || signatureWritten !== packageMeta.signatureSize) throw new Error('incomplete_frame');
          const archiveDigest = archiveHash.digest('hex'), signatureDigest = signatureHash.digest('hex');
          if (archiveDigest !== packageMeta.archiveSha256 || signatureDigest !== packageMeta.signatureSha256) throw new Error('package_digest_mismatch');
          await Promise.all([archiveHandle.sync(), signatureHandle.sync()]);
          await Promise.all([archiveHandle.close(), signatureHandle.close()]); archiveHandle = null; signatureHandle = null;
          validRequest = true; used = true;
          const bundle = { envelope: header, package: { ...packageMeta,
            archivePath: path.join(tempDir, 'package.zip'), signaturePath: path.join(tempDir, 'signature.sig') } };
          return onBundle(bundle);
        }).then(async answer => {
          if (finished) return;
          let payload;
          try { payload = Buffer.from(JSON.stringify(answer) + '\n', 'utf8'); }
          catch { return fail('invalid_response'); }
          if (payload.length > maxFrameBytes) return fail('too_large');
          finished = true;
          await cleanup();
          socket.end(payload, notifyComplete);
        }).catch(error => fail(error?.message === 'incomplete_frame' ? 'incomplete_frame' : 'rejected'));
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

module.exports = { createDirectDocSyncServer, listPrivateIpv4, privateIpv4, MAX_FRAME_BYTES, MAX_PACKAGE_BYTES,
  MAX_SIGNATURE_BYTES, MAX_WAIT_MS, BUNDLE_FORMAT, packageProof, packageProofInput, validatePackageHeader };
