// Conflict-safe merge rules for direct device-to-device document sync.
// Transport is deliberately separate: this module never opens a socket and only accepts
// an authenticated, scope-matched snapshot supplied by its caller.
import { LOCAL_DOCS_FORMAT, MAX_DOCS, MAX_DOC_BYTES } from './local-docs.mjs';
import { KDF_ITERATIONS, KDF_MIN_ITERATIONS, makeAccessCode, normalizeAccessCode } from './pc-to-phone.mjs';

export const DIRECT_DOC_SYNC_FORMAT = 'smartmaktab.direct-doc-sync.v1';
export const MAX_DIRECT_DOC_SYNC_BYTES = 64 * 1024 * 1024;
const MAX_FOLDERS = 2000;
const UUID = /^[0-9a-f-]{36}$/i;

function validScope(scope) {
  return Boolean(scope && UUID.test(scope.userId || '') && UUID.test(scope.organizationId || '') &&
    /^[a-z0-9-]{3,90}$/.test(scope.cabinetId || ''));
}

function sameScope(a, b) {
  return a?.userId === b?.userId && a?.organizationId === b?.organizationId && a?.cabinetId === b?.cabinetId;
}

function byteLength(text) {
  return new TextEncoder().encode(text).byteLength;
}

function stableId(prefix, value) {
  // FNV-1a is used only for deterministic identifiers, never for authentication or integrity.
  let hash = 0x811c9dc5;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return `${prefix}-${hash.toString(16).padStart(8, '0')}`;
}

function contentIdentity(doc) {
  return `${doc.contentHash || ''}|${doc.title || ''}|${doc.folderId || ''}|${doc.html || ''}`;
}

function cleanSnapshot(snapshot, scope, { preserveRemote = false } = {}) {
  if (!snapshot || snapshot.format !== LOCAL_DOCS_FORMAT || snapshot.version !== 1 || !sameScope(snapshot.scope, scope) ||
      !Array.isArray(snapshot.documents) || !Array.isArray(snapshot.folders) || !Array.isArray(snapshot.versions)) {
    return { ok: false, reason: 'invalid_snapshot' };
  }
  if (snapshot.documents.length > MAX_DOCS || snapshot.folders.length > MAX_FOLDERS || snapshot.versions.length > MAX_DOCS * 20 ||
      (Array.isArray(snapshot.remote) && snapshot.remote.length > MAX_DOCS)) {
    return { ok: false, reason: 'too_many_items' };
  }
  let bytes = 0;
  const documents = [];
  const seenDocs = new Set();
  for (const doc of snapshot.documents) {
    if (!doc || typeof doc.id !== 'string' || !doc.id || doc.id.length > 160 || seenDocs.has(doc.id) ||
        typeof doc.title !== 'string' || doc.title.length > 200 || typeof doc.html !== 'string' || doc.html.length > MAX_DOC_BYTES) {
      return { ok: false, reason: 'invalid_document' };
    }
    seenDocs.add(doc.id);
    bytes += byteLength(JSON.stringify(doc));
    documents.push({ ...doc });
  }
  const folders = [];
  const seenFolders = new Set();
  for (const folder of snapshot.folders) {
    if (!folder || typeof folder.id !== 'string' || !folder.id || folder.id.length > 160 || seenFolders.has(folder.id) ||
        typeof folder.name !== 'string' || folder.name.length > 180) return { ok: false, reason: 'invalid_folder' };
    seenFolders.add(folder.id);
    bytes += byteLength(JSON.stringify(folder));
    folders.push({ ...folder });
  }
  const versions = [];
  const seenVersions = new Set();
  for (const version of snapshot.versions) {
    if (!version || typeof version.id !== 'string' || !version.id || version.id.length > 180 || seenVersions.has(version.id) ||
        typeof version.docId !== 'string' || typeof version.html !== 'string' || version.html.length > MAX_DOC_BYTES) {
      return { ok: false, reason: 'invalid_version' };
    }
    seenVersions.add(version.id);
    bytes += byteLength(JSON.stringify(version));
    versions.push({ ...version });
  }
  if (bytes > MAX_DIRECT_DOC_SYNC_BYTES) return { ok: false, reason: 'too_large' };
  return { ok: true, snapshot: { ...snapshot, documents, folders, versions, remote: preserveRemote && Array.isArray(snapshot.remote) ? snapshot.remote : [] } };
}

/**
 * Merge a peer's local document snapshot without deleting or silently overwriting local work.
 * - Documents that exist on only one device are copied.
 * - Identical documents are de-duplicated.
 * - Different versions of the same document are both kept: the local document keeps its ID,
 *   and the peer version is added under a deterministic copy ID with a visible conflict suffix.
 * - Deletions are intentionally not propagated; this operation never removes local bytes.
 */
export function mergeDirectDocSnapshot(localSnapshot, peerSnapshot, { scope, peerLabel = 'дигар дастгоҳ', now = new Date().toISOString() } = {}) {
  if (!validScope(scope)) return { ok: false, reason: 'invalid_scope' };
  const local = cleanSnapshot(localSnapshot, scope, { preserveRemote: true });
  if (!local.ok) return local;
  const peer = cleanSnapshot(peerSnapshot, scope);
  if (!peer.ok) return peer;
  const merged = local.snapshot;
  const foldersById = new Map(merged.folders.map(folder => [folder.id, folder]));
  const peerFolderMap = new Map();
  for (const folder of peer.snapshot.folders) {
    const existing = foldersById.get(folder.id);
    if (!existing) {
      foldersById.set(folder.id, folder);
      peerFolderMap.set(folder.id, folder.id);
    } else if (existing.name === folder.name) {
      peerFolderMap.set(folder.id, folder.id);
    } else {
      let copyId = stableId('folder-sync', `${scope.userId}|${scope.organizationId}|${scope.cabinetId}|${folder.id}|${folder.name}`);
      const copyName = `${folder.name} (${peerLabel})`.slice(0, 180);
      while (foldersById.has(copyId) && foldersById.get(copyId).name !== copyName) copyId += '-x';
      foldersById.set(copyId, { ...folder, id: copyId, name: copyName });
      peerFolderMap.set(folder.id, copyId);
    }
  }

  const documentsById = new Map(merged.documents.map(doc => [doc.id, doc]));
  const existingIdentity = new Map(merged.documents.map(doc => [`${doc.id}|${contentIdentity(doc)}`, doc.id]));
  const existingConflictCopy = new Map(merged.documents
    .filter(doc => doc.directSyncConflict?.originalDocumentId)
    .map(doc => [`${doc.directSyncConflict.originalDocumentId}|${doc.contentHash || ''}|${doc.html}`, doc.id]));
  let imported = 0, duplicates = 0, conflicts = 0;
  const peerDocIdMap = new Map();
  for (const peerDoc of peer.snapshot.documents) {
    const normalized = { ...peerDoc, folderId: peerDoc.folderId ? (peerFolderMap.get(peerDoc.folderId) || null) : (peerDoc.folderId || null) };
    const localDoc = documentsById.get(peerDoc.id);
    if (!localDoc) {
      documentsById.set(normalized.id, normalized);
      existingIdentity.set(`${normalized.id}|${contentIdentity(normalized)}`, normalized.id);
      peerDocIdMap.set(peerDoc.id, normalized.id);
      imported += 1;
      continue;
    }
    if (contentIdentity(localDoc) === contentIdentity(normalized) && localDoc.html === normalized.html) {
      peerDocIdMap.set(peerDoc.id, localDoc.id);
      duplicates += 1;
      continue;
    }
    const identityKey = `${normalized.id}|${contentIdentity(normalized)}`;
    const conflictCopyKey = `${normalized.id}|${normalized.contentHash || ''}|${normalized.html}`;
    const priorCopyId = existingIdentity.get(identityKey) || existingConflictCopy.get(conflictCopyKey);
    if (priorCopyId) {
      peerDocIdMap.set(peerDoc.id, priorCopyId);
      duplicates += 1;
      continue;
    }
    let copyId = stableId('doc-sync', `${scope.userId}|${scope.organizationId}|${scope.cabinetId}|${peerDoc.id}|${contentIdentity(normalized)}|${normalized.html}`);
    while (documentsById.has(copyId) && documentsById.get(copyId).html !== normalized.html) copyId += '-x';
    const copy = {
      ...normalized,
      id: copyId,
      title: `${normalized.title} (${peerLabel} — нусхаи баҳсӣ)`.slice(0, 180),
      directSyncConflict: { originalDocumentId: peerDoc.id, source: peerLabel, detectedAt: now },
      remoteId: null,
      remoteRevision: null,
      remoteHash: null,
      remoteTitle: null,
      conflict: null,
    };
    documentsById.set(copyId, copy);
    existingIdentity.set(identityKey, copyId);
    existingConflictCopy.set(conflictCopyKey, copyId);
    peerDocIdMap.set(peerDoc.id, copyId);
    conflicts += 1;
    imported += 1;
  }

  const versionsById = new Map(merged.versions.map(version => [version.id, version]));
  for (const version of peer.snapshot.versions) {
    const mappedDocId = peerDocIdMap.get(version.docId) || version.docId;
    let id = version.id;
    const current = versionsById.get(id);
    if (current && (current.docId !== mappedDocId || current.html !== version.html || current.title !== version.title)) {
      id = stableId('ver-sync', `${mappedDocId}|${version.id}|${version.html}`);
    }
    if (!versionsById.has(id)) versionsById.set(id, { ...version, id, docId: mappedDocId });
  }

  const result = {
    ...merged,
    folders: [...foldersById.values()],
    documents: [...documentsById.values()],
    versions: [...versionsById.values()],
    updatedAt: now,
  };
  const size = byteLength(JSON.stringify(result));
  if (result.documents.length > MAX_DOCS || result.folders.length > MAX_FOLDERS || size > MAX_DIRECT_DOC_SYNC_BYTES) {
    return { ok: false, reason: 'merged_store_too_large' };
  }
  return { ok: true, store: result, summary: Object.freeze({ imported, duplicates, conflicts, preservedLocal: local.snapshot.documents.length }) };
}

export function directDocSyncEnvelope(snapshot, scope, deviceId) {
  if (!validScope(scope) || typeof deviceId !== 'string' || !deviceId || deviceId.length > 160) return { ok: false, reason: 'invalid_scope' };
  const checked = cleanSnapshot(snapshot, scope);
  if (!checked.ok) return checked;
  return { ok: true, envelope: { format: DIRECT_DOC_SYNC_FORMAT, version: 1, scope: { ...scope }, deviceId, snapshot: checked.snapshot } };
}

export function validateDirectDocSyncEnvelope(envelope, expectedScope) {
  if (!envelope || envelope.format !== DIRECT_DOC_SYNC_FORMAT || envelope.version !== 1 || !sameScope(envelope.scope, expectedScope) ||
      typeof envelope.deviceId !== 'string' || !envelope.deviceId || envelope.deviceId.length > 160) return { ok: false, reason: 'invalid_envelope' };
  const checked = cleanSnapshot(envelope.snapshot, expectedScope);
  return checked.ok ? { ok: true, envelope: { ...envelope, snapshot: checked.snapshot } } : checked;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const subtle = () => globalThis.crypto?.subtle;
const b64 = bytes => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const unb64 = text => {
  const binary = atob(text);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
};
const random = size => {
  const out = new Uint8Array(size);
  globalThis.crypto.getRandomValues(out);
  return out;
};

async function encryptionKey(code, salt, iterations, usages) {
  const api = subtle();
  if (!api) throw new Error('WebCrypto is unavailable');
  const baseKey = await api.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveKey']);
  return api.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, baseKey,
    { name: 'AES-GCM', length: 256 }, false, usages);
}

/** Encrypts a scope-only snapshot for the USB-tether transport. The code is out-of-band. */
export async function encryptDirectDocSnapshot(snapshot, scope, deviceId, { code = makeAccessCode(), createdAt = new Date().toISOString(), direction = '' } = {}) {
  const checked = directDocSyncEnvelope(snapshot, scope, deviceId);
  if (!checked.ok) return checked;
  const normalized = normalizeAccessCode(code);
  if (!normalized) return { ok: false, reason: 'invalid_code' };
  const salt = random(16), iv = random(12);
  if (direction && !['send', 'receive'].includes(direction)) return { ok: false, reason: 'invalid_direction' };
  const header = {
    format: `${DIRECT_DOC_SYNC_FORMAT}.encrypted`, version: 1, cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-HMAC-SHA256', iterations: KDF_ITERATIONS, salt: b64(salt), iv: b64(iv),
    createdAt,
    ...(direction ? { direction } : {}),
  };
  const plaintext = encoder.encode(JSON.stringify(checked.envelope));
  if (plaintext.byteLength > MAX_DIRECT_DOC_SYNC_BYTES) return { ok: false, reason: 'too_large' };
  const key = await encryptionKey(normalized, salt, KDF_ITERATIONS, ['encrypt']);
  const ciphertext = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(JSON.stringify(header)), tagLength: 128 }, key, plaintext));
  const envelope = { ...header, ciphertext: b64(ciphertext) };
  if (byteLength(JSON.stringify(envelope)) > MAX_DIRECT_DOC_SYNC_BYTES) return { ok: false, reason: 'too_large' };
  return { ok: true, envelope, code: normalized };
}

/** Decrypts and validates a peer snapshot before it can reach the local-store merge. */
export async function decryptDirectDocSnapshot(envelope, expectedScope, code) {
  if (!envelope || envelope.format !== `${DIRECT_DOC_SYNC_FORMAT}.encrypted` || envelope.version !== 1 ||
      envelope.cipher !== 'AES-256-GCM' || envelope.kdf !== 'PBKDF2-HMAC-SHA256' ||
      !Number.isInteger(envelope.iterations) || envelope.iterations < KDF_MIN_ITERATIONS || envelope.iterations > 2000000 ||
      typeof envelope.createdAt !== 'string' || typeof envelope.ciphertext !== 'string') return { ok: false, reason: 'invalid_envelope' };
  const normalized = normalizeAccessCode(code);
  if (!normalized) return { ok: false, reason: 'invalid_code' };
  let salt, iv, ciphertext;
  try {
    salt = unb64(envelope.salt);
    iv = unb64(envelope.iv);
    ciphertext = unb64(envelope.ciphertext);
  } catch { return { ok: false, reason: 'invalid_envelope' }; }
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16 || ciphertext.length > MAX_DIRECT_DOC_SYNC_BYTES) return { ok: false, reason: 'invalid_envelope' };
  const { ciphertext: _ciphertext, ...header } = envelope;
  try {
    const key = await encryptionKey(normalized, salt, envelope.iterations, ['decrypt']);
    const plaintext = await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(JSON.stringify(header)), tagLength: 128 }, key, ciphertext);
    const inner = JSON.parse(decoder.decode(plaintext));
    const checked = validateDirectDocSyncEnvelope(inner, expectedScope);
    if (!checked.ok) return { ok: false, reason: checked.reason || 'scope_mismatch' };
    if (envelope.direction && !['send', 'receive'].includes(envelope.direction)) return { ok: false, reason: 'invalid_direction' };
    return { ...checked, direction: envelope.direction || '' };
  } catch { return { ok: false, reason: 'cannot_open' }; }
}
