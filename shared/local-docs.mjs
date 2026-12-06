// Documents and folders that live on the computer, so a cabinet works without internet.
//
// The rules this module enforces, and why:
//  - every folder and document belongs to one account, one school and one position; a record
//    of another scope is never listed, opened or overwritten — it is simply not this scope's;
//  - a save is written, read back and only then reported as saved; a failed write leaves the
//    previous bytes exactly as they were and reports a failure instead of a fake success;
//  - every save keeps the previous version, so "save" can never destroy what was written
//    before, and a conflict can be settled later instead of on the spot;
//  - nothing here talks to the network. Synchronisation is a separate, explicit step
//    (`planSync`) that only *proposes* work and never overwrites either side silently.
//
// Storage layout (one JSON document under one key per scope, so a write is atomic):
//   smartmaktab.offline.docs.v1.<position>.<school>.<account>
// A separate key holds what still has to be sent to the cloud:
//   smartmaktab.offline.docs.queue.v1.<position>.<school>.<account>
import { scopedKeyFor, validScopedScope } from './offline-scope-store.mjs';

export const LOCAL_DOCS_FORMAT = 'smartmaktab.offline-docs.v1';
export const LOCAL_DOCS_VERSION = 1;
export const MAX_DOC_BYTES = 4 * 1024 * 1024;
export const MAX_DOCS = 2000;
// How many previous versions of one document are kept on the computer.
export const MAX_VERSIONS = 20;

const KEY_PREFIX = 'smartmaktab.offline.docs.v1.';
const QUEUE_PREFIX = 'smartmaktab.offline.docs.queue.v1.';

export function localDocsKey(scope) {
  if (!validScopedScope(scope)) return null;
  return `${KEY_PREFIX}${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
}

export function localDocsQueueKey(scope) {
  if (!validScopedScope(scope)) return null;
  return `${QUEUE_PREFIX}${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
}

function sameScope(a, b) {
  return Boolean(a && b) && a.userId === b.userId && a.organizationId === b.organizationId && a.cabinetId === b.cabinetId;
}

function emptyStore(scope) {
  return {
    format: LOCAL_DOCS_FORMAT,
    version: LOCAL_DOCS_VERSION,
    scope: { userId: scope.userId, organizationId: scope.organizationId, cabinetId: scope.cabinetId },
    folders: [],
    documents: [],
    versions: [],
    remote: [],
    updatedAt: new Date(0).toISOString(),
  };
}

// A store that cannot be read is never treated as an empty one: that would let a save
// overwrite a person's work. It is reported as unreadable and the caller must not write.
export function parseLocalDocs(raw, scope) {
  if (raw === null || raw === undefined || raw === '') return { store: emptyStore(scope), source: 'empty' };
  if (typeof raw !== 'string' || raw.length > MAX_DOC_BYTES * 8) return { store: null, source: 'invalid', reason: 'too_large' };
  let value;
  try { value = JSON.parse(raw); } catch { return { store: null, source: 'invalid', reason: 'not_json' }; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { store: null, source: 'invalid', reason: 'not_object' };
  if (!sameScope(value.scope, scope)) return { store: null, source: 'invalid', reason: 'scope_mismatch' };
  if (value.format !== LOCAL_DOCS_FORMAT || value.version !== LOCAL_DOCS_VERSION) return { store: null, source: 'invalid', reason: 'unknown_format' };
  const folders = Array.isArray(value.folders) ? value.folders.filter(folder => folder && typeof folder.id === 'string' && typeof folder.name === 'string') : [];
  const documents = Array.isArray(value.documents) ? value.documents.filter(doc => doc && typeof doc.id === 'string' && typeof doc.html === 'string') : [];
  const versions = Array.isArray(value.versions) ? value.versions.filter(item => item && typeof item.docId === 'string' && typeof item.html === 'string') : [];
  const remote = Array.isArray(value.remote) ? value.remote : [];
  return {
    store: {
      format: LOCAL_DOCS_FORMAT,
      version: LOCAL_DOCS_VERSION,
      scope: { userId: scope.userId, organizationId: scope.organizationId, cabinetId: scope.cabinetId },
      folders, documents, versions, remote,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date(0).toISOString(),
    },
    source: 'stored',
  };
}

function hashText(text) {
  // A cheap, stable content identity: the same bytes give the same number, so a repeated
  // save is recognised as "nothing changed" without storing a second copy.
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = (h1 ^ code) >>> 0; h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 + code * 31) >>> 0; h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}${text.length.toString(16)}`;
}

function newId(prefix, now) {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${now.toString(36)}-${random}`;
}

// One write path for the whole store: read, change, write, read back. The caller gets the
// truth about whether the bytes are on disk.
function writeStore(storage, key, store) {
  const text = JSON.stringify({ ...store, updatedAt: new Date().toISOString() });
  // A full disk or a blocked store throws. That is a failed save, not a crash for the caller.
  try {
    storage.setItem(key, text);
  } catch {
    return { ok: false, reason: 'write_failed' };
  }
  const back = storage.getItem(key);
  if (back !== text) return { ok: false, reason: 'write_diverged' };
  return { ok: true, bytes: text.length };
}

function pruneVersions(store) {
  if (store.versions.length <= MAX_VERSIONS * Math.max(1, store.documents.length)) return store;
  // Keep the newest versions per document, oldest dropped first.
  const byDoc = new Map();
  for (const item of store.versions) {
    const list = byDoc.get(item.docId) || [];
    list.push(item);
    byDoc.set(item.docId, list);
  }
  const kept = [];
  for (const list of byDoc.values()) {
    list.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    kept.push(...list.slice(0, MAX_VERSIONS));
  }
  return { ...store, versions: kept };
}

export function listFolders(store) {
  return [...store.folders].sort((a, b) => a.name.localeCompare(b.name));
}

export function listDocuments(store, { folderId = '' } = {}) {
  const inFolder = folderId ? store.documents.filter(doc => doc.folderId === folderId) : store.documents;
  return [...inFolder].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

// What a person sees in one folder: the documents, plus whether anything in it is still
// only on this computer. A cabinet must be able to say "not sent yet" without guessing.
export function folderContents(store, folderId) {
  return listDocuments(store, { folderId }).map(doc => ({
    id: doc.id,
    title: doc.title,
    updatedAt: doc.updatedAt,
    bytes: doc.html.length,
    localOnly: !doc.remoteId,
    // A conflict that a person has already settled is history, not a question: only an
    // unanswered one is shown as needing a choice.
    hasConflict: Boolean(doc.conflict && !doc.conflict.resolvedAt),
    hasServerDeleted: Boolean(doc.serverDeleted && !doc.serverDeleted.resolvedAt),
    versions: store.versions.filter(item => item.docId === doc.id).length,
  }));
}

export function createFolder(store, { name, now = Date.now() } = {}) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!clean) return { ok: false, reason: 'empty_name' };
  if (store.folders.length >= MAX_DOCS) return { ok: false, reason: 'too_many_folders' };
  const folder = { id: newId('fld', now), name: clean, createdAt: new Date(now).toISOString() };
  return { ok: true, folder, store: { ...store, folders: [...store.folders, folder] } };
}

export function renameFolder(store, { folderId, name } = {}) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!clean) return { ok: false, reason: 'empty_name' };
  const folder = store.folders.find(item => item.id === folderId);
  if (!folder) return { ok: false, reason: 'not_found' };
  return { ok: true, store: { ...store, folders: store.folders.map(item => (item.id === folderId ? { ...item, name: clean } : item)) } };
}

// Deleting a folder never deletes the documents inside it: they are moved to the root, so a
// person cannot lose work by tidying up.
export function deleteFolder(store, { folderId } = {}) {
  const folder = store.folders.find(item => item.id === folderId);
  if (!folder) return { ok: false, reason: 'not_found' };
  return {
    ok: true,
    movedToRoot: store.documents.filter(doc => doc.folderId === folderId).length,
    store: {
      ...store,
      folders: store.folders.filter(item => item.id !== folderId),
      documents: store.documents.map(doc => (doc.folderId === folderId ? { ...doc, folderId: null } : doc)),
    },
  };
}

export function createDocument(store, { title, folderId = '', html = '<p><br></p>', now = Date.now() } = {}) {
  if (store.documents.length >= MAX_DOCS) return { ok: false, reason: 'too_many_documents' };
  const clean = String(title || '').trim().replace(/\s+/g, ' ').slice(0, 180) || 'Ҳуҷҷати нав';
  if (folderId && !store.folders.some(folder => folder.id === folderId)) return { ok: false, reason: 'folder_not_found' };
  if (typeof html !== 'string' || html.length > MAX_DOC_BYTES) return { ok: false, reason: 'too_large' };
  const stamp = new Date(now).toISOString();
  const doc = {
    id: newId('doc', now),
    title: clean,
    folderId,
    html,
    revision: 1,
    contentHash: hashText(html),
    createdAt: stamp,
    updatedAt: stamp,
    remoteId: null,
    remoteRevision: null,
    remoteHash: null,
    remoteTitle: null,
    conflict: null,
  };
  return { ok: true, document: doc, store: { ...store, documents: [...store.documents, doc] } };
}

// A save is a new revision, and the bytes that were there before become a version. Saving
// the very same content again is not a new revision: it must not look like progress, and it
// must not fill the version history with copies.
export function saveDocument(store, { documentId, html, title, now = Date.now(), source = 'local' } = {}) {
  const doc = store.documents.find(item => item.id === documentId);
  if (!doc) return { ok: false, reason: 'not_found' };
  if (typeof html !== 'string') return { ok: false, reason: 'invalid_html' };
  if (html.length > MAX_DOC_BYTES) return { ok: false, reason: 'too_large' };
  const nextHash = hashText(html);
  const nextTitle = typeof title === 'string'
    ? (title.trim() ? title.trim().replace(/\s+/g, ' ').slice(0, 180) : (source === 'conflict-remote' ? '' : doc.title))
    : doc.title;
  if (nextHash === doc.contentHash && nextTitle === doc.title) {
    return { ok: true, unchanged: true, document: doc, store };
  }
  const stamp = new Date(now).toISOString();
  const version = {
    id: newId('ver', now),
    docId: doc.id,
    title: doc.title,
    html: doc.html,
    revision: doc.revision,
    contentHash: doc.contentHash,
    savedAt: stamp,
    source,
  };
  const updated = {
    ...doc,
    title: nextTitle,
    html,
    revision: doc.revision + 1,
    contentHash: nextHash,
    updatedAt: stamp,
  };
  const nextStore = pruneVersions({ ...store, documents: store.documents.map(item => (item.id === doc.id ? updated : item)), versions: [...store.versions, version] });
  return { ok: true, unchanged: false, document: updated, version, store: nextStore };
}

export function restoreVersion(store, { documentId, versionId, now = Date.now() } = {}) {
  const version = store.versions.find(item => item.docId === documentId && item.id === versionId);
  if (!version) return { ok: false, reason: 'version_not_found' };
  // Restoring is itself a save: the bytes being replaced are kept, so nothing is lost.
  return saveDocument(store, { documentId, html: version.html, title: version.title, now, source: 'restore' });
}

// Deleting moves the document to the trash list of versions; the bytes stay until the
// caller explicitly purges them, so an accidental delete is recoverable on this computer.
export function deleteDocument(store, { documentId, now = Date.now() } = {}) {
  const doc = store.documents.find(item => item.id === documentId);
  if (!doc) return { ok: false, reason: 'not_found' };
  const keep = { id: newId('ver', now), docId: doc.id, title: doc.title, html: doc.html, revision: doc.revision, contentHash: doc.contentHash, savedAt: new Date(now).toISOString(), source: 'delete' };
  return {
    ok: true,
    store: pruneVersions({ ...store, documents: store.documents.filter(item => item.id !== documentId), versions: [...store.versions, keep] }),
  };
}

// ---------------------------------------------------------------------------
// Synchronisation with the cloud. Nothing here sends or receives by itself: it prepares a
// plan, and applying a plan is a separate, explicit choice.
// ---------------------------------------------------------------------------

// Record what the cloud has for this document. Called only with data that came from the
// server, so a later comparison knows which side changed.
export function noteRemoteCopy(store, { documentId, remoteId, remoteHash, remoteTitle = null, remoteRevision = null, remoteUpdatedAt = null, now = Date.now() } = {}) {
  const doc = store.documents.find(item => item.id === documentId);
  if (!doc) return { ok: false, reason: 'not_found' };
  const updated = { ...doc, remoteId, remoteHash, remoteTitle, remoteRevision, remoteUpdatedAt, syncedAt: new Date(now).toISOString() };
  return { ok: true, document: updated, store: { ...store, documents: store.documents.map(item => (item.id === doc.id ? updated : item)) } };
}

// What has to happen for this scope's documents when the network comes back:
//  - `upload`: only on this computer, or changed locally after the last sync;
//  - `download`: the same content on both sides was already fine, nothing to do;
//  - `conflict`: both sides changed. BOTH versions are kept — the local one stays as it is
//    and the remote one is stored beside it — until a person chooses. Nothing is overwritten.
export function planSync(store) {
  const upload = [], download = [], conflict = [], inSync = [], deletedOnServer = [];
  for (const doc of store.documents) {
    if (doc.serverDeleted && !doc.serverDeleted.resolvedAt) {
      deletedOnServer.push({ documentId: doc.id, title: doc.title, remoteId: doc.serverDeleted.remoteId || doc.remoteId || null });
      continue;
    }
    if (!doc.remoteId) { upload.push({ documentId: doc.id, title: doc.title, reason: 'local_only' }); continue; }
    const localChanged = doc.contentHash !== doc.remoteHash || typeof doc.remoteTitle !== 'string' || doc.title !== doc.remoteTitle;
    const remoteChanged = typeof doc.remoteHash === 'string' && doc.remoteHash !== doc.contentHash;
    if (!localChanged) { inSync.push({ documentId: doc.id, title: doc.title }); continue; }
    if (!remoteChanged) { upload.push({ documentId: doc.id, title: doc.title, reason: 'local_edit' }); continue; }
    conflict.push({ documentId: doc.id, title: doc.title, localHash: doc.contentHash, remoteHash: doc.remoteHash });
  }
  // A document that exists only in the cloud is not invented here: it is reported so the
  // caller can fetch it when the network allows.
  const missingLocally = Array.isArray(store.remote) ? store.remote.filter(item => !store.documents.some(doc => doc.remoteId === item.remoteId)) : [];
  return Object.freeze({
    upload: Object.freeze(upload),
    download: Object.freeze(download),
    conflict: Object.freeze(conflict),
    inSync: Object.freeze(inSync),
    deletedOnServer: Object.freeze(deletedOnServer),
    missingLocally: Object.freeze(missingLocally),
  });
}

// Mark that the cloud entity this document pointed to was confirmed deleted on the server while
// local changes exist. Nothing is deleted and nothing is auto-recreated: a deterministic
// crash-safe recovery ID is recorded so an explicit recovery choice is idempotent across crashes.
export function markServerDeleted(store, { documentId, remoteId = null, remoteRevision = null, reason = 'server_deleted_local_changed', now = Date.now() } = {}) {
  const doc = store.documents.find(item => item.id === documentId);
  if (!doc) return { ok: false, reason: 'not_found' };
  const stamp = new Date(now).toISOString();
  const existingRecoveryId = doc.serverDeleted?.recoveryDocId;
  let recoveryDocId = typeof existingRecoveryId === 'string' && existingRecoveryId ? existingRecoveryId : `doc-rec-${hashText(`${doc.id}|${remoteId || doc.remoteId || ''}|${doc.createdAt || stamp}`).slice(0, 20)}`;
  while (store.documents.some(item => item.id === recoveryDocId && item.id !== doc.id)) {
    recoveryDocId = `${recoveryDocId.slice(0, 28)}-${Math.random().toString(36).slice(2, 6)}`;
  }
  const updated = {
    ...doc,
    serverDeleted: {
      detectedAt: doc.serverDeleted?.detectedAt || stamp,
      remoteId: remoteId || doc.remoteId || null,
      remoteRevision: remoteRevision ?? doc.remoteRevision ?? null,
      reason,
      recoveryDocId,
      resolvedAt: null,
    },
  };
  return {
    ok: true,
    document: updated,
    store: { ...store, documents: store.documents.map(item => (item.id === doc.id ? updated : item)) },
  };
}

// Explicit user-driven recovery of a document whose cloud copy was deleted: re-identifies the
// local document under its crash-safe `recoveryDocId` as a brand-new unsynced entity, keeps all
// local version history attached to the new ID, and records provenance without touching the
// soft-deleted cloud record.
export function reidentifyDeletedDocument(store, { documentId, now = Date.now() } = {}) {
  const doc = store.documents.find(item => item.id === documentId);
  if (!doc) return { ok: false, reason: 'not_found' };
  if (doc.conflict && !doc.conflict.resolvedAt) return { ok: false, reason: 'conflict_pending' };
  if (!doc.serverDeleted || doc.serverDeleted.resolvedAt) return { ok: false, reason: 'not_server_deleted' };
  const stamp = new Date(now).toISOString();
  let nextId = typeof doc.serverDeleted.recoveryDocId === 'string' && doc.serverDeleted.recoveryDocId
    ? doc.serverDeleted.recoveryDocId
    : `doc-rec-${hashText(`${doc.id}|${doc.remoteId || ''}|${stamp}`).slice(0, 20)}`;
  if (nextId === doc.id || store.documents.some(item => item.id === nextId)) {
    nextId = newId('doc', now);
  }
  const snapshotVersion = {
    id: newId('ver', now),
    docId: nextId,
    previousDocId: doc.id,
    title: doc.title,
    html: doc.html,
    revision: doc.revision,
    contentHash: doc.contentHash,
    savedAt: stamp,
    source: 'recovered-from-deleted',
  };
  const relinkedVersions = store.versions.map(item => (
    item.docId === doc.id
      ? { ...item, docId: nextId, previousDocId: item.previousDocId || doc.id }
      : item
  ));
  const recovered = {
    ...doc,
    id: nextId,
    updatedAt: stamp,
    remoteId: null,
    remoteRevision: null,
    remoteHash: null,
    remoteTitle: null,
    conflict: null,
    serverDeleted: null,
    recoveredFrom: {
      clientDocId: doc.id,
      remoteId: doc.serverDeleted.remoteId || doc.remoteId || null,
      remoteRevision: doc.serverDeleted.remoteRevision ?? doc.remoteRevision ?? null,
      recoveredAt: stamp,
    },
  };
  return {
    ok: true,
    previousDocumentId: doc.id,
    document: recovered,
    store: pruneVersions({
      ...store,
      documents: store.documents.map(item => (item.id === doc.id ? recovered : item)),
      versions: [...relinkedVersions, snapshotVersion],
    }),
  };
}

// A conflict is settled by a person, and both sides are kept until then. `remoteHtml` is what
// the server has; it is stored as a version of the local document, and the local bytes are
// kept as well, so either choice is still possible afterwards.
export function startConflict(store, { documentId, remoteHtml, remoteHash = null, remoteTitle = undefined, now = Date.now() } = {}) {
  const doc = store.documents.find(item => item.id === documentId);
  if (!doc) return { ok: false, reason: 'not_found' };
  if (typeof remoteHtml !== 'string' || remoteHtml.length > MAX_DOC_BYTES) return { ok: false, reason: 'invalid_html' };
  const stamp = new Date(now).toISOString();
  const resolvedRemoteTitle = typeof remoteTitle === 'string'
    ? remoteTitle.trim().replace(/\s+/g, ' ').slice(0, 180)
    : doc.title;
  const remoteVersion = {
    id: newId('ver', now),
    docId: doc.id,
    title: resolvedRemoteTitle,
    html: remoteHtml,
    revision: null,
    contentHash: remoteHash || hashText(remoteHtml),
    savedAt: stamp,
    source: 'remote',
  };
  const localVersion = {
    id: newId('ver', now),
    docId: doc.id,
    title: doc.title,
    html: doc.html,
    revision: doc.revision,
    contentHash: doc.contentHash,
    savedAt: stamp,
    source: 'local-before-conflict',
  };
  const updated = {
    ...doc,
    conflict: {
      detectedAt: stamp,
      remoteHash: remoteVersion.contentHash,
      remoteTitle: resolvedRemoteTitle,
      localHash: doc.contentHash,
      localTitle: doc.title,
      remoteVersionId: remoteVersion.id,
      localVersionId: localVersion.id,
      resolvedAt: null,
      choice: null,
    },
  };
  return {
    ok: true,
    document: updated,
    store: pruneVersions({ ...store, documents: store.documents.map(item => (item.id === doc.id ? updated : item)), versions: [...store.versions, localVersion, remoteVersion] }),
  };
}

// The choice itself: keep the computer version (and remember the remote one as a version),
// or take the remote version (and keep the local bytes as a version). Either way both sets
// of bytes are still on this computer afterwards.
export function resolveConflict(store, { documentId, choice, now = Date.now() } = {}) {
  const doc = store.documents.find(item => item.id === documentId);
  if (!doc || !doc.conflict) return { ok: false, reason: 'no_conflict' };
  if (choice !== 'local' && choice !== 'remote') return { ok: false, reason: 'invalid_choice' };
  if (choice === 'local') {
    const updated = { ...doc, conflict: { ...doc.conflict, resolvedAt: new Date(now).toISOString(), choice } };
    return { ok: true, document: updated, store: { ...store, documents: store.documents.map(item => (item.id === doc.id ? updated : item)) } };
  }
  const remoteVersion = store.versions.find(item => item.id === doc.conflict.remoteVersionId);
  if (!remoteVersion) return { ok: false, reason: 'remote_version_missing' };
  const saved = saveDocument(store, { documentId, html: remoteVersion.html, title: remoteVersion.title, now, source: 'conflict-remote' });
  if (!saved.ok) return saved;
  const updated = { ...saved.document, conflict: { ...doc.conflict, resolvedAt: new Date(now).toISOString(), choice } };
  return { ok: true, document: updated, store: { ...store, documents: saved.store.documents.map(item => (item.id === doc.id ? updated : item)) } };
}

// ---------------------------------------------------------------------------
// The device-facing service: the same store, one scope, one storage backend.
// ---------------------------------------------------------------------------

export function createLocalDocs({ storage = null, scope, now = () => Date.now() } = {}) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new Error('A storage backend is required');
  }
  if (!validScopedScope(scope)) throw new Error('A scope (account, school, position) is required');
  const key = localDocsKey(scope);
  const queueKey = localDocsQueueKey(scope);

  function read() {
    const parsed = parseLocalDocs(storage.getItem(key), scope);
    if (!parsed.store) return { ok: false, reason: parsed.reason || 'unreadable', store: null };
    return { ok: true, store: parsed.store, source: parsed.source };
  }

  function commit(next, { extra = null } = {}) {
    const result = writeStore(storage, key, next);
    if (!result.ok) return { ok: false, reason: result.reason, store: null };
    if (extra) {
      const queueResult = writeStore(storage, queueKey, extra);
      if (!queueResult.ok) return { ok: false, reason: 'queue_write_failed', store: read().store };
    }
    return { ok: true, store: read().store };
  }

  function withStore(mutate) {
    const current = read();
    if (!current.ok) return { ok: false, reason: current.reason };
    const result = mutate(current.store);
    if (!result || result.ok !== true) return { ok: false, reason: result?.reason || 'refused' };
    const committed = commit(result.store);
    if (!committed.ok) return { ok: false, reason: committed.reason };
    return { ...result, ok: true, store: committed.store };
  }

  return Object.freeze({
    scope: Object.freeze({ ...scope }),
    key,
    queueKey,
    read,
    // Replaces this scoped document store only after validating the full candidate and reading
    // the committed bytes back. Direct device sync uses this as its atomic local commit point.
    replaceStore(candidate) {
      if (!candidate || !sameScope(candidate.scope, scope) || candidate.format !== LOCAL_DOCS_FORMAT || candidate.version !== LOCAL_DOCS_VERSION) {
        return { ok: false, reason: 'scope_mismatch' };
      }
      const checked = parseLocalDocs(JSON.stringify(candidate), scope);
      if (!checked.store) return { ok: false, reason: checked.reason || 'invalid_store' };
      const result = writeStore(storage, key, checked.store);
      if (!result.ok) return { ok: false, reason: result.reason };
      const committed = read();
      return committed.ok ? { ok: true, store: committed.store } : { ok: false, reason: committed.reason || 'readback_failed' };
    },
    status() {
      const current = read();
      if (!current.ok) return { ok: false, reason: current.reason };
      const list = current.store;
      return {
        ok: true,
        source: current.source,
        folders: list.folders.length,
        documents: list.documents.length,
        localOnly: list.documents.filter(doc => !doc.remoteId).length,
        conflicts: list.documents.filter(doc => doc.conflict && !doc.conflict.resolvedAt).length,
        deletedOnServer: list.documents.filter(doc => doc.serverDeleted && !doc.serverDeleted.resolvedAt).length,
        versions: list.versions.length,
        bytes: current.store.documents.reduce((total, doc) => total + doc.html.length, 0),
      };
    },
    folders: () => listFolders(read().store || emptyStore(scope)),
    documents: options => listDocuments(read().store || emptyStore(scope), options),
    contents: folderId => folderContents(read().store || emptyStore(scope), folderId),
    createFolder: name => withStore(store => createFolder(store, { name, now: now() })),
    renameFolder: ({ folderId, name }) => withStore(store => renameFolder(store, { folderId, name })),
    deleteFolder: folderId => withStore(store => deleteFolder(store, { folderId })),
    createDocument: ({ title, folderId = '', html = '<p><br></p>' }) => withStore(store => createDocument(store, { title, folderId, html, now: now() })),
    saveDocument: ({ documentId, html, title }) => withStore(store => saveDocument(store, { documentId, html, title, now: now() })),
    restoreVersion: ({ documentId, versionId }) => withStore(store => restoreVersion(store, { documentId, versionId, now: now() })),
    deleteDocument: documentId => withStore(store => deleteDocument(store, { documentId, now: now() })),
    versions: documentId => (read().store?.versions || []).filter(item => item.docId === documentId).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt))),
    planSync: () => planSync(read().store || emptyStore(scope)),
    noteRemoteCopy: options => withStore(store => noteRemoteCopy(store, { ...options, now: now() })),
    markServerDeleted: options => withStore(store => markServerDeleted(store, { ...options, now: now() })),
    reidentifyDeletedDocument: options => withStore(store => reidentifyDeletedDocument(store, { ...options, now: now() })),
    startConflict: options => withStore(store => startConflict(store, { ...options, now: now() })),
    resolveConflict: ({ documentId, choice }) => withStore(store => resolveConflict(store, { documentId, choice, now: now() })),
    // The queue is what still has to go to the cloud. It is written beside the documents so
    // a crash cannot leave "saved" without "to be sent".
    queue() {
      const parsed = parseQueue(storage.getItem(queueKey));
      return parsed;
    },
    setQueue(items) {
      const result = writeStore(storage, queueKey, { format: LOCAL_DOCS_QUEUE_FORMAT, version: 1, items });
      return result.ok ? { ok: true, items } : { ok: false, reason: result.reason };
    },
  });
}

export const LOCAL_DOCS_QUEUE_FORMAT = 'smartmaktab.offline-docs-queue.v1';

function parseQueue(raw) {
  if (!raw) return { format: LOCAL_DOCS_QUEUE_FORMAT, version: 1, items: [] };
  try {
    const value = JSON.parse(raw);
    if (value?.format !== LOCAL_DOCS_QUEUE_FORMAT || !Array.isArray(value.items)) return { format: LOCAL_DOCS_QUEUE_FORMAT, version: 1, items: [], invalid: true };
    return { format: LOCAL_DOCS_QUEUE_FORMAT, version: 1, items: value.items };
  } catch {
    return { format: LOCAL_DOCS_QUEUE_FORMAT, version: 1, items: [], invalid: true };
  }
}

// The scope-bound key used by the general cabinet store, so documents can also be exported
// through the same scope-bound path as other records when a person asks for a copy.
export function documentRecordKey(scope, documentId) {
  return scopedKeyFor(scope, `smartmaktab.demo.doc.${documentId}`);
}
