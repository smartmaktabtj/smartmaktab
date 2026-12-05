// The phone side of the transfer, as the tests use it.
//
// This is a port of `native/android/app/src/main/java/tj/smartmaktab/app/PcPhoneTransfer.java`.
// It exists because the Android class cannot run in Node: it needs a device for SQLite and the
// platform's crypto. The port keeps the same checks in the same order, the same key derivation,
// the same limits and the same token formula, and `tests/pc-to-phone-end-to-end.test.mjs` proves
// it against the real server. The Android class itself is exercised separately:
//   * it is compiled in CI (`android-java-compile`);
//   * it is tested on the JVM against a file written by the PC
//     (`tests/java/tj/smartmaktab/app/PcPhoneTransferTest.java`);
//   * and an automated check keeps the constants of the two in step
//     (`tests/pc-to-phone-parity.test.mjs`).
//
// What this file deliberately does NOT do is invent behaviour the Java does not have. Where the
// Java refuses, this refuses; where the Java is silent, this is silent.

'use strict';

const crypto = require('node:crypto');

const FORMAT = 'smartmaktab.pc-to-phone.v2';
const VERSION = 2;
const MIN_ITERATIONS = 120000;
const MAX_ITERATIONS = 2000000;
const CODE_ALPHABET = '23456789ABCDEFGHIJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 9;
const MAX_FILE_BYTES = 12 * 1024 * 1024;
const MAX_DOCUMENT_CHARS = 8000000;
const MAX_DOCUMENTS = 2000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CABINET = /^(school|office|raesat)-[a-z0-9-]{2,80}$/;
const HASH = /^[a-f0-9]{16,64}$/;

const PREFIX = 'smartmaktab.phone.queue.1.';
const PENDING_PREFIX = `${PREFIX}pending.`;
const SENT_PREFIX = `${PREFIX}sent.`;
const TRANSFER_PREFIX = `${PREFIX}transfer.`;

function normalizeCode(input) {
  if (input === null || input === undefined) return null;
  const cleaned = String(input).toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (cleaned.length !== CODE_LENGTH) return null;
  for (const letter of cleaned) if (!CODE_ALPHABET.includes(letter)) return null;
  return `${cleaned.slice(0, 3)}-${cleaned.slice(3, 6)}-${cleaned.slice(6)}`;
}

function validScope(scope) {
  return Boolean(scope) && typeof scope === 'object'
    && UUID.test(scope.userId || '') && UUID.test(scope.organizationId || '') && CABINET.test(scope.cabinetId || '');
}

function sameScope(a, b) {
  return Boolean(a && b) && a.userId === b.userId && a.organizationId === b.organizationId && a.cabinetId === b.cabinetId;
}

// The bytes the PC authenticated. Field order is part of the contract.
function headerBytes(header) {
  const scope = header.scope;
  return Buffer.from([
    header.format, String(header.version), header.cipher, header.kdf, String(header.iterations),
    header.salt, header.transferId, String(header.createdAt),
    scope.userId, scope.organizationId, scope.cabinetId,
  ].join('\n'), 'utf8');
}

function deriveKey(code, salt, iterations) {
  return crypto.pbkdf2Sync(Buffer.from(code, 'utf8'), salt, iterations, 32, 'sha256');
}

// The same token as `syncTokenFor` in shared/local-docs-sync.mjs and `token` in the Java class:
// the document, the text, the base revision, and (when non-empty) the title.
function token(clientDocId, contentHash, baseRevision, title = '') {
  const titlePart = title ? `|${title}` : '';
  const seed = `${clientDocId}|${contentHash}|${baseRevision}${titlePart}`;
  let h1 = 0x811c9dc5n, h2 = 0x01000193n;
  for (let i = 0; i < seed.length; i += 1) {
    const code = BigInt(seed.charCodeAt(i));
    h1 = ((h1 ^ code) * 0x01000193n) & 0xffffffffn;
    h2 = ((h2 + code * 31n) * 0x85ebca6bn) & 0xffffffffn;
  }
  const pad = value => value.toString(16).padStart(8, '0');
  return `t${pad(h1)}${pad(h2)}${seed.length.toString(16)}`;
}

// The queue lives in the phone's SQLite in the real application. Here it is the same flat
// key/value shape SmartMaktabDb exposes, over a Map, so the same naming and the same reads are
// exercised.
function memoryDb() {
  const rows = new Map();
  return {
    getItem: key => (rows.has(key) ? rows.get(key) : null),
    setItem: (key, value) => { rows.set(key, value); return true; },
    removeItem: key => { rows.delete(key); return true; },
    keysStartingWith(prefix) {
      return [...rows.keys()].filter(key => key.startsWith(prefix)).sort();
    },
  };
}

function createPhoneReceiver({ db } = {}) {
  const store = db || memoryDb();

  function keys(prefix, scope) {
    const marker = `${prefix}${scope.organizationId}.${scope.cabinetId}.${scope.userId}`;
    return store.keysStartingWith(marker).filter(key => key === marker || key.startsWith(`${marker}.`)).sort();
  }

  function pending(scope) {
    return keys(PENDING_PREFIX, scope).map(key => ({ ...JSON.parse(store.getItem(key)), slot: key }));
  }

  function accept(raw, typedCode, account) {
    if (!raw) return { ok: false, reason: 'empty' };
    const text = String(raw);
    if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) return { ok: false, reason: 'too_large' };
    let file;
    try {
      file = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'not_json' };
    }
    const header = file && file.header;
    if (!header) return { ok: false, reason: 'unknown_format' };
    if (header.format !== FORMAT) return { ok: false, reason: 'unknown_format' };
    if (header.version !== VERSION) return { ok: false, reason: 'unknown_version' };
    if (header.cipher !== 'AES-256-GCM' || header.kdf !== 'PBKDF2-HMAC-SHA256') return { ok: false, reason: 'unsupported_cipher' };
    const iterations = header.iterations;
    if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) return { ok: false, reason: 'weak_kdf' };
    if (!validScope(header.scope)) return { ok: false, reason: 'invalid_scope' };
    if (!validScope(account)) return { ok: false, reason: 'no_account' };
    if (!sameScope(header.scope, account)) return { ok: false, reason: 'scope_mismatch' };

    const code = normalizeCode(typedCode);
    if (!code) return { ok: false, reason: 'invalid_code' };

    let salt, iv, payload;
    try {
      salt = Buffer.from(header.salt, 'base64');
      iv = Buffer.from(String(file.iv), 'base64');
      payload = Buffer.from(String(file.payload), 'base64');
    } catch {
      return { ok: false, reason: 'damaged' };
    }
    if (salt.length < 16 || iv.length !== 12 || payload.length < 17) return { ok: false, reason: 'damaged' };

    let plaintext;
    try {
      const key = deriveKey(code, salt, iterations);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(headerBytes(header));
      decipher.setAuthTag(payload.subarray(payload.length - 16));
      plaintext = Buffer.concat([decipher.update(payload.subarray(0, payload.length - 16)), decipher.final()]);
    } catch {
      return { ok: false, reason: 'cannot_open' };
    }

    let inside;
    try {
      inside = JSON.parse(plaintext.toString('utf8'));
    } catch {
      return { ok: false, reason: 'damaged' };
    }
    if (!validScope(inside && inside.scope)) return { ok: false, reason: 'invalid_scope' };
    if (!sameScope(inside.scope, header.scope)) return { ok: false, reason: 'scope_mismatch' };
    if (!sameScope(inside.scope, account)) return { ok: false, reason: 'scope_mismatch' };

    const documents = inside.documents;
    if (!Array.isArray(documents) || documents.length === 0) return { ok: false, reason: 'no_documents' };
    if (documents.length > MAX_DOCUMENTS) return { ok: false, reason: 'too_many_documents' };
    const accepted = [];
    const seen = new Set();
    let total = 0;
    for (const doc of documents) {
      if (!doc || typeof doc !== 'object') return { ok: false, reason: 'invalid_document' };
      if (typeof doc.clientDocId !== 'string' || !doc.clientDocId || doc.clientDocId.length > 120) return { ok: false, reason: 'invalid_document' };
      if (typeof doc.html !== 'string' || doc.html.length > MAX_DOCUMENT_CHARS) return { ok: false, reason: 'document_too_large' };
      if (typeof doc.contentHash !== 'string' || !HASH.test(doc.contentHash)) return { ok: false, reason: 'invalid_hash' };
      if (seen.has(doc.clientDocId)) return { ok: false, reason: 'duplicate_document_id' };
      seen.add(doc.clientDocId);
      total += doc.html.length;
      if (total > 4 * MAX_DOCUMENT_CHARS) return { ok: false, reason: 'too_large' };
      accepted.push({
        clientDocId: doc.clientDocId,
        title: String(doc.title || '').trim().slice(0, 180),
        html: doc.html,
        contentHash: doc.contentHash,
        revision: Number.isInteger(doc.revision) ? doc.revision : 0,
        baseRevision: Number.isInteger(doc.baseRevision) && doc.baseRevision >= 0 ? doc.baseRevision : 0,
      });
    }

    // Queueing: once per transfer. The same file again is not queued twice.
    const transferId = String(header.transferId || '');
    const marker = `${TRANSFER_PREFIX}${account.organizationId}.${account.cabinetId}.${account.userId}.${transferId}`;
    if (store.getItem(marker) !== null) {
      return { ok: true, duplicate: true, queued: 0, documents: accepted.length, transferId };
    }
    for (const doc of accepted) {
      const slot = `${PENDING_PREFIX}${account.organizationId}.${account.cabinetId}.${account.userId}.${doc.clientDocId}`;
      const priorRaw = store.getItem(slot);
      if (priorRaw) {
        try {
          const prior = JSON.parse(priorRaw);
          if (prior.conflict || prior.serverDeleted) {
            return { ok: false, reason: 'conflict_pending', clientDocId: doc.clientDocId };
          }
        } catch {}
      }
    }
    for (const doc of accepted) {
      const slot = `${PENDING_PREFIX}${account.organizationId}.${account.cabinetId}.${account.userId}.${doc.clientDocId}`;
      const base = Math.max(0, doc.baseRevision || 0);
      store.setItem(slot, JSON.stringify({ ...doc, baseRevision: base, transferId, confirmed: false, attempts: 0, token: token(doc.clientDocId, doc.contentHash, base, doc.title) }));
    }
    store.setItem(marker, JSON.stringify({ transferId, at: Date.now(), documents: accepted.length }));
    return { ok: true, duplicate: false, queued: accepted.length, documents: accepted.length, transferId, scope: { ...inside.scope } };
  }

  async function recoverLostConflict(transport, item, account) {
    try {
      const listed = await transport.rpc('sync_local_document_list', {
        p_org_id: account.organizationId,
        p_cabinet_id: account.cabinetId,
        p_include_html: false,
      });
      if (listed && listed.ok === true && Array.isArray(listed.documents)) {
        const row = listed.documents.find(entry => entry && entry.client_doc_id === item.clientDocId);
        if (row && typeof row.conflict_hash === 'string') {
          const titleMatches = typeof row.conflict_title === 'string'
            ? row.conflict_title === item.title
            : row.title === item.title;
          if (row.conflict_hash.toLowerCase() === item.contentHash.toLowerCase() && titleMatches) {
            return { ok: true, status: 'conflict', revision: row.revision || 0 };
          }
        }
      }
    } catch {}
    return null;
  }

  async function send(transport, account, limit = 50) {
    const waiting = pending(account);
    let sent = 0, failed = 0, conflicts = 0, attempted = 0;
    const results = [];
    for (const item of waiting) {
      if (attempted >= Math.max(1, limit)) break;
      if (item.conflict) {
        conflicts += 1;
        continue;
      }
      if (item.serverDeleted) {
        failed += 1;
        continue;
      }
      attempted += 1;
      const base = Math.max(0, item.baseRevision || 0);
      let answer;
      try {
        answer = await transport.rpc('sync_local_document_push', {
          p_client_doc_id: item.clientDocId,
          p_org_id: account.organizationId,
          p_cabinet_id: account.cabinetId,
          p_title: item.title,
          p_html: item.html,
          p_content_hash: item.contentHash,
          p_base_revision: base,
          p_client_token: token(item.clientDocId, item.contentHash, base, item.title || ''),
        });
      } catch (error) {
        const errMsg = String(error && error.message ? error.message : error).slice(0, 200);
        if (errMsg.includes('document_conflict_pending')) {
          const recovered = await recoverLostConflict(transport, item, account);
          if (recovered) {
            item.conflict = true;
            item.conflictRevision = recovered.revision || 0;
            item.conflictAt = Date.now();
            store.setItem(item.slot, JSON.stringify(stripSlot(item)));
            conflicts += 1;
            results.push({ clientDocId: item.clientDocId, ok: false, reason: 'conflict' });
            continue;
          }
        }
        if (errMsg.includes('document_deleted')) {
          item.serverDeleted = true;
          item.deletedAt = Date.now();
          store.setItem(item.slot, JSON.stringify(stripSlot(item)));
          failed += 1;
          results.push({ clientDocId: item.clientDocId, ok: false, reason: 'document_deleted' });
          continue;
        }
        // No answer is a failure: the document stays where it is.
        item.attempts = (item.attempts || 0) + 1;
        item.lastError = errMsg;
        item.lastTriedAt = Date.now();
        store.setItem(item.slot, JSON.stringify(stripSlot(item)));
        failed += 1;
        results.push({ clientDocId: item.clientDocId, ok: false, reason: 'network_error' });
        continue;
      }
      if (!answer || answer.ok !== true) {
        const msg = answer ? String(answer.message || answer.status || 'refused') : 'refused';
        if (msg.includes('document_conflict_pending')) {
          const recovered = await recoverLostConflict(transport, item, account);
          if (recovered) {
            item.conflict = true;
            item.conflictRevision = recovered.revision || 0;
            item.conflictAt = Date.now();
            store.setItem(item.slot, JSON.stringify(stripSlot(item)));
            conflicts += 1;
            results.push({ clientDocId: item.clientDocId, ok: false, reason: 'conflict' });
            continue;
          }
        }
        if (msg.includes('document_deleted')) {
          item.serverDeleted = true;
          item.deletedAt = Date.now();
          store.setItem(item.slot, JSON.stringify(stripSlot(item)));
          failed += 1;
          results.push({ clientDocId: item.clientDocId, ok: false, reason: 'document_deleted' });
          continue;
        }
        item.attempts = (item.attempts || 0) + 1;
        item.lastError = msg;
        store.setItem(item.slot, JSON.stringify(stripSlot(item)));
        failed += 1;
        results.push({ clientDocId: item.clientDocId, ok: false, reason: item.lastError });
        continue;
      }
      const status = answer.status;
      if (status === 'conflict') {
        // Both versions are on the server. The queue keeps ours and says a person must choose.
        item.conflict = true;
        item.conflictRevision = answer.revision || 0;
        item.conflictAt = Date.now();
        store.setItem(item.slot, JSON.stringify(stripSlot(item)));
        conflicts += 1;
        results.push({ clientDocId: item.clientDocId, ok: false, reason: 'conflict' });
        continue;
      }
      const serverHash = typeof answer.content_hash === 'string' ? answer.content_hash : null;
      const serverDocId = typeof answer.document_id === 'string' && answer.document_id ? answer.document_id : null;
      const serverRevision = Number.isInteger(answer.revision) ? answer.revision : 0;
      if (!['created', 'updated', 'unchanged'].includes(status) || !serverDocId || serverRevision < 1) {
        item.attempts = (item.attempts || 0) + 1;
        item.lastError = 'invalid_server_receipt';
        store.setItem(item.slot, JSON.stringify(stripSlot(item)));
        failed += 1;
        results.push({ clientDocId: item.clientDocId, ok: false, reason: 'invalid_server_receipt' });
        continue;
      }
      if (serverHash === null || serverHash.toLowerCase() !== item.contentHash.toLowerCase()) {
        // An answer for other text is not a confirmation of this text.
        item.attempts = (item.attempts || 0) + 1;
        item.lastError = 'server_hash_differs';
        store.setItem(item.slot, JSON.stringify(stripSlot(item)));
        failed += 1;
        results.push({ clientDocId: item.clientDocId, ok: false, reason: 'server_hash_differs' });
        continue;
      }
      if (typeof answer.title === 'string' && answer.title !== (item.title || '')) {
        item.attempts = (item.attempts || 0) + 1;
        item.lastError = 'server_title_differs';
        store.setItem(item.slot, JSON.stringify(stripSlot(item)));
        failed += 1;
        results.push({ clientDocId: item.clientDocId, ok: false, reason: 'server_title_differs' });
        continue;
      }
      store.removeItem(item.slot);
      store.setItem(`${SENT_PREFIX}${account.organizationId}.${account.cabinetId}.${account.userId}.${item.transferId}.${item.clientDocId}`,
        JSON.stringify({ clientDocId: item.clientDocId, serverDocumentId: serverDocId, revision: serverRevision, contentHash: serverHash, title: item.title || '' }));
      sent += 1;
      results.push({ clientDocId: item.clientDocId, ok: true, status, duplicate: Boolean(answer.duplicate) });
    }
    return { ok: failed === 0 && conflicts === 0, attempted, sent, failed, conflicts, remaining: pending(account).length, results };
  }

  function answer(account, transferId) {
    const wanted = String(transferId || '');
    const accepted = [];
    for (const key of keys(SENT_PREFIX, account)) {
      if (wanted && !key.startsWith(`${SENT_PREFIX}${account.organizationId}.${account.cabinetId}.${account.userId}.${wanted}.`)) continue;
      const item = JSON.parse(store.getItem(key));
      accepted.push({
        clientDocId: item.clientDocId,
        serverDocumentId: item.serverDocumentId,
        revision: item.revision,
        contentHash: item.contentHash,
        ...(typeof item.title === 'string' ? { title: item.title } : {}),
      });
      if (accepted.length >= 500) break;
    }
    const refused = pending(account)
      .filter(item => item.conflict || item.serverDeleted)
      .map(item => ({ clientDocId: item.clientDocId, reason: item.serverDeleted ? 'document_deleted' : 'conflict' }));
    return { transferId: wanted, accepted, refused, answeredAt: Date.now() };
  }

  return { accept, send, answer, pending, store };
}

function stripSlot(item) {
  const { slot, ...rest } = item;
  return rest;
}

module.exports = {
  createPhoneReceiver, normalizeCode, token, headerBytes,
  FORMAT, VERSION, MIN_ITERATIONS, MAX_ITERATIONS, CODE_ALPHABET, CODE_LENGTH,
  PREFIX, PENDING_PREFIX, SENT_PREFIX, TRANSFER_PREFIX,
};
