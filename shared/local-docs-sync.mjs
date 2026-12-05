// Sending the documents written on this computer to the account.
//
// `local-docs.mjs` decides *what* has to be sent; this module does the sending, so every path
// (the button in the interface, a retry after a restart, the queue after the network comes
// back) obeys the same rules:
//
//  1. What has to be sent is always derived from the local store itself (`planSync`), never
//     from a separate list. A list can be lost or half-written; the documents cannot.
//  2. One document at a time. A failure on one document does not stop the others.
//  3. Every send carries the revision the computer last saw, so the server can answer
//     `conflict` instead of overwriting somebody else's text. Both versions are then kept,
//     on the server and on this computer, until a person chooses.
//  4. Every send carries a token that is stable for that attempt (document + text + revision).
//     A dropped connection or a second press therefore cannot create a second document: the
//     retry finds its own token and the server answers `duplicate`.
//  5. Only the server's answer counts as success. Until then the document stays "not sent".
//     A journal beside the documents records the last attempt and its refusal, so the
//     interface can say "could not be sent: …" after a restart too.
//  6. Nothing here reaches the network by itself: the caller passes `rpc`, so the same code
//     runs in the browser, in Electron and in tests.
import { localDocsKey, localDocsQueueKey } from './local-docs.mjs';

export const SYNC_JOURNAL_FORMAT = 'smartmaktab.offline-docs-sync.v1';

const JOURNAL_PREFIX = 'smartmaktab.offline.docs.sync.v1.';

export function syncJournalKey(scope) {
  if (!scope?.cabinetId || !scope?.organizationId || !scope?.userId) return null;
  return `${JOURNAL_PREFIX}${scope.cabinetId}.${scope.organizationId}.${scope.userId}`;
}

// A stable identity for one attempt: the document, the text being sent and the revision it is
// based on. The same text sent again gives the same token — which is exactly what makes a
// retry idempotent on the server.
export function syncTokenFor({ documentId, contentHash, baseRevision = 0, title }) {
  const seed = `${documentId}|${contentHash}|${baseRevision}${typeof title === 'string' ? `|${title}` : ''}`;
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < seed.length; i += 1) {
    const code = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + code * 31, 0x85ebca6b) >>> 0;
  }
  return `t${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}${seed.length.toString(16)}`;
}

function readJournal(raw) {
  if (!raw) return { entries: [], invalid: false };
  try {
    const value = JSON.parse(raw);
    if (value?.format !== SYNC_JOURNAL_FORMAT || !Array.isArray(value.entries)) return { entries: [], invalid: true };
    return { entries: value.entries, invalid: false };
  } catch {
    return { entries: [], invalid: true };
  }
}

function writeJournalled(storage, key, entries) {
  const text = JSON.stringify({ format: SYNC_JOURNAL_FORMAT, version: 1, entries });
  try {
    storage.setItem(key, text);
  } catch {
    return { ok: false, reason: 'write_failed' };
  }
  // Read back: a journal that silently did not land would let the interface claim "sent".
  if (storage.getItem(key) !== text) return { ok: false, reason: 'write_diverged' };
  return { ok: true };
}

export function createLocalDocsSync({ docs, storage, scope, rpc, now = () => Date.now() } = {}) {
  if (!docs || typeof docs.read !== 'function') throw new Error('A local documents store is required');
  if (typeof rpc !== 'function') throw new Error('An rpc function is required');
  const clearKey = localDocsKey(scope);
  const journalKey = syncJournalKey(scope);
  if (!clearKey || !journalKey) throw new Error('A scope (account, school, position) is required');
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new Error('A storage backend is required');
  }

  const entries = () => readJournal(storage.getItem(journalKey)).entries;
  const saveEntries = list => writeJournalled(storage, journalKey, list);
  const entryFor = documentId => entries().find(item => item.documentId === documentId) || null;
  const putEntry = (documentId, patch) => {
    const list = entries();
    const existing = list.find(item => item.documentId === documentId);
    const next = existing ? { ...existing, ...patch } : { documentId, ...patch };
    saveEntries(existing ? list.map(item => (item.documentId === documentId ? next : item)) : [...list, next]);
    return next;
  };
  const dropEntry = documentId => saveEntries(entries().filter(item => item.documentId !== documentId));

  const documents = () => {
    const state = docs.read();
    return state.ok ? state.store.documents : [];
  };

  // What still has to go, with what is known about the last attempt.
  //
  // "Still has to go" is decided here, not by the server list: a document the account does not
  // have at all, or whose text differs from what the account last acknowledged. A document with
  // an unresolved conflict is NOT sent — it waits for a person, because sending it again would
  // either overwrite the other version or make a second conflict.
  //
  // Note that a document whose text changed while the account also changed is still put in this
  // list: the computer does not decide who wins. It sends with the revision it last saw, and the
  // server answers `conflict` — which is the only answer that can be trusted.
  function pending() {
    return documents()
      .filter(doc => !(doc.conflict && !doc.conflict.resolvedAt))
      .filter(doc => !(doc.serverDeleted && !doc.serverDeleted.resolvedAt))
      .filter(doc => !doc.remoteId || doc.contentHash !== doc.remoteHash || typeof doc.remoteTitle !== 'string' || doc.title !== doc.remoteTitle)
      .map(doc => {
        const entry = entryFor(doc.id);
        return {
          documentId: doc.id,
          title: doc.title,
          reason: !doc.remoteId ? 'local_only' : 'local_edit',
          baseRevision: Number.isInteger(doc.remoteRevision) && doc.remoteRevision > 0 ? doc.remoteRevision : 0,
          attempts: entry?.attempts || 0,
          lastError: entry?.lastError || null,
          lastTriedAt: entry?.lastTriedAt || null,
        };
      });
  }

  function status() {
    docs.planSync();
    const allDocs = documents();
    const waiting = pending();
    const failed = waiting.filter(item => item.lastError);
    const unresolved = allDocs.filter(doc => doc.conflict && !doc.conflict.resolvedAt).length;
    const deletedOnServer = allDocs.filter(doc => doc.serverDeleted && !doc.serverDeleted.resolvedAt).length;
    return Object.freeze({
      pending: waiting.length,
      conflicts: unresolved,
      deletedOnServer,
      inSync: Math.max(0, allDocs.length - waiting.length - unresolved - deletedOnServer),
      failed: failed.length,
      lastError: failed[0]?.lastError || null,
      items: Object.freeze(waiting),
    });
  }

  async function verifyAndMarkServerDeleted(doc, token, baseRevision, knownAttempts) {
    try {
      const listing = await rpc('sync_local_document_list', {
        p_org_id: scope.organizationId,
        p_cabinet_id: scope.cabinetId,
        p_include_html: false,
      });
      const row = Array.isArray(listing?.documents)
        ? listing.documents.find(item => item.client_doc_id === doc.id)
        : null;
      if (!listing?.ok || !row || row.deleted !== true || (doc.remoteId && row.document_id !== doc.remoteId)) {
        throw new Error('deleted_not_verified');
      }
      const marked = docs.markServerDeleted?.({
        documentId: doc.id,
        remoteId: row.document_id || doc.remoteId || null,
        remoteRevision: Number.isInteger(row.revision) ? row.revision : doc.remoteRevision,
        reason: 'server_deleted_local_changed',
      });
      if (!marked || !marked.ok) {
        return { ok: false, status: 'record_failed', reason: marked?.reason || 'write_failed', documentId: doc.id };
      }
      putEntry(doc.id, {
        token,
        contentHash: doc.contentHash,
        title: doc.title,
        baseRevision,
        attempts: knownAttempts + 1,
        lastTriedAt: new Date(now()).toISOString(),
        lastError: 'server_deleted_local_changed',
      });
      return { ok: false, status: 'server_deleted', reason: 'server_deleted_local_changed', documentId: doc.id };
    } catch {
      putEntry(doc.id, {
        token,
        contentHash: doc.contentHash,
        title: doc.title,
        baseRevision,
        attempts: knownAttempts + 1,
        lastTriedAt: new Date(now()).toISOString(),
        lastError: 'document_deleted_unverified',
      });
      return { ok: false, status: 'document_deleted_unverified', reason: 'document_deleted_unverified', documentId: doc.id, token };
    }
  }

  // One document. Returns the server's answer — never a guess.
  async function pushOne(documentId) {
    const doc = documents().find(item => item.id === documentId);
    if (!doc) return { ok: false, status: 'not_found', documentId };
    if (doc.conflict && !doc.conflict.resolvedAt) return { ok: false, status: 'conflict_pending', documentId };
    if (doc.serverDeleted && !doc.serverDeleted.resolvedAt) return { ok: false, status: 'server_deleted_pending', reason: 'server_deleted_local_changed', documentId };
    const baseRevision = Number.isInteger(doc.remoteRevision) && doc.remoteRevision > 0 ? doc.remoteRevision : 0;
    // The token belongs to this text and this base revision. Retrying the same text keeps it;
    // editing the text produces a new one, which is a genuinely new send.
    const known = entryFor(documentId);
    const token = known?.token && known.contentHash === doc.contentHash && known.title === doc.title && known.baseRevision === baseRevision
      ? known.token
      : syncTokenFor({ documentId, contentHash: doc.contentHash, baseRevision, title: doc.title });

    let answer;
    try {
      answer = await rpc('sync_local_document_push', {
        p_client_doc_id: doc.id,
        p_org_id: scope.organizationId,
        p_cabinet_id: scope.cabinetId,
        p_title: doc.title,
        p_html: doc.html,
        p_content_hash: doc.contentHash,
        p_base_revision: baseRevision,
        p_client_token: token,
      });
    } catch (error) {
      const reason = error?.message || 'network_error';
      // A previous push may have created a conflict even though its response was lost.
      // Recover only if the stored conflict is byte-for-byte this send (and conflict_title,
      // or server title on pre-migration servers, matches).
      if (reason === 'document_conflict_pending') {
        try {
          const listing = await rpc('sync_local_document_list', { p_org_id: scope.organizationId, p_cabinet_id: scope.cabinetId, p_include_html: true });
          const row = Array.isArray(listing?.documents) ? listing.documents.find(item => item.client_doc_id === doc.id) : null;
          const conflictTitleMatches = row && typeof row.conflict_title === 'string'
            ? row.conflict_title === doc.title
            : row?.title === doc.title;
          if (!listing?.ok || !row || row.deleted !== false || row.has_conflict !== true ||
              typeof row.document_id !== 'string' || !row.document_id || (doc.remoteId && row.document_id !== doc.remoteId) ||
              !Number.isInteger(row.revision) || row.revision < 1 || typeof row.content_hash !== 'string' || !row.content_hash ||
              typeof row.html !== 'string' || typeof row.title !== 'string' || row.conflict_html !== doc.html || !conflictTitleMatches) {
            throw new Error('conflict_not_verified');
          }
          answer = {
            ok: true,
            status: 'conflict',
            document_id: row.document_id,
            revision: row.revision,
            stored_hash: row.content_hash,
            stored_html: row.html,
            stored_title: row.title,
            conflict_title: typeof row.conflict_title === 'string' ? row.conflict_title : row.title,
            recovered: true,
          };
        } catch {
          putEntry(documentId, { token, contentHash: doc.contentHash, title: doc.title, baseRevision, attempts: (known?.attempts || 0) + 1, lastTriedAt: new Date(now()).toISOString(), lastError: 'conflict_not_verified' });
          return { ok: false, status: 'conflict_not_verified', documentId };
        }
      } else if (reason === 'document_deleted') {
        return verifyAndMarkServerDeleted(doc, token, baseRevision, known?.attempts || 0);
      } else {
        putEntry(documentId, { token, contentHash: doc.contentHash, title: doc.title, baseRevision, attempts: (known?.attempts || 0) + 1, lastTriedAt: new Date(now()).toISOString(), lastError: reason });
        return { ok: false, status: 'network_error', reason, documentId, token };
      }
    }
    if (!answer || answer.ok !== true) {
      const reason = answer?.message || answer?.status || 'refused';
      if (reason === 'document_deleted') {
        return verifyAndMarkServerDeleted(doc, token, baseRevision, known?.attempts || 0);
      }
      putEntry(documentId, { token, contentHash: doc.contentHash, title: doc.title, baseRevision, attempts: (known?.attempts || 0) + 1, lastTriedAt: new Date(now()).toISOString(), lastError: reason });
      return { ok: false, status: answer?.status || 'refused', reason, documentId, token };
    }

    if (answer.status === 'conflict') {
      // The server did NOT take this text; it kept its own and kept ours beside it. Locally the
      // same thing happens: our text becomes a version, the server text is stored beside it.
      let remoteHtml = answer.stored_html;
      let remoteTitle = typeof answer.stored_title === 'string'
        ? answer.stored_title
        : (typeof answer.title === 'string' ? answer.title : undefined);
      if (typeof remoteHtml !== 'string') {
        // The production RPC returns hashes only on conflict. Retrieve the
        // actual remote version before offering either choice; a hash is not a document.
        try {
          const listing = await rpc('sync_local_document_list', { p_org_id: scope.organizationId, p_cabinet_id: scope.cabinetId, p_include_html: true });
          const remote = Array.isArray(listing?.documents) ? listing.documents.find(item => item.document_id === answer.document_id && item.client_doc_id === doc.id) : null;
          if (!listing?.ok || !remote || remote.content_hash !== answer.stored_hash || typeof remote.html !== 'string') throw new Error('remote_version_unavailable');
          remoteHtml = remote.html;
          if (typeof remote.title === 'string') remoteTitle = remote.title;
        } catch (error) {
          putEntry(documentId, { token, contentHash: doc.contentHash, title: doc.title, baseRevision, attempts: (known?.attempts || 0) + 1, lastTriedAt: new Date(now()).toISOString(), lastError: 'remote_version_unavailable' });
          return { ok: false, status: 'remote_version_unavailable', documentId };
        }
      }
      // Do not label newer local edits as the version that the server received.
      const current = documents().find(item => item.id === documentId);
      if (!current || current.html !== doc.html || current.title !== doc.title || current.contentHash !== doc.contentHash || (current.conflict && !current.conflict.resolvedAt)) {
        putEntry(documentId, { token, contentHash: doc.contentHash, title: doc.title, baseRevision, attempts: (known?.attempts || 0) + 1, lastTriedAt: new Date(now()).toISOString(), lastError: 'local_version_changed' });
        return { ok: false, status: 'local_version_changed', documentId };
      }
      const conflict = docs.startConflict({ documentId, remoteHtml, remoteHash: answer.stored_hash || null, remoteTitle });
      if (!conflict.ok) return { ok: false, status: 'record_failed', reason: conflict.reason, documentId };
      docs.noteRemoteCopy({
        documentId,
        remoteId: answer.document_id || doc.remoteId || null,
        remoteHash: answer.stored_hash || null,
        remoteTitle: typeof remoteTitle === 'string' ? remoteTitle : doc.title,
        remoteRevision: answer.revision ?? null,
      });
      putEntry(documentId, { token, contentHash: doc.contentHash, title: doc.title, baseRevision, attempts: (known?.attempts || 0) + 1, lastTriedAt: new Date(now()).toISOString(), lastError: 'conflict' });
      return { ok: true, status: 'conflict', documentId, answer };
    }

    // Fail closed on partial, stale or malformed acknowledgements. Never mark an
    // edit as sent just because an endpoint returned an arbitrary {ok:true}.
    if (!['created', 'updated', 'unchanged'].includes(answer.status) ||
        typeof answer.content_hash !== 'string' || answer.content_hash.toLowerCase() !== doc.contentHash.toLowerCase() ||
        (typeof answer.title === 'string' && answer.title !== doc.title) ||
        typeof answer.document_id !== 'string' || !answer.document_id ||
        !Number.isInteger(answer.revision) || answer.revision < 1) {
      putEntry(documentId, { token, contentHash: doc.contentHash, title: doc.title, baseRevision, attempts: (known?.attempts || 0) + 1, lastTriedAt: new Date(now()).toISOString(), lastError: 'invalid_server_confirmation' });
      return { ok: false, status: 'invalid_server_confirmation', documentId, token };
    }

    // Accepted: remember exactly what the server holds, so the next comparison knows which
    // side changed. The document is marked sent only here, after the answer.
    const noted = docs.noteRemoteCopy({
      documentId,
      remoteId: answer.document_id || doc.remoteId || null,
      remoteHash: answer.content_hash || doc.contentHash,
      remoteTitle: doc.title,
      remoteRevision: answer.revision ?? null,
    });
    if (!noted.ok) return { ok: false, status: 'record_failed', reason: noted.reason, documentId };
    dropEntry(documentId);
    return { ok: true, status: answer.status, duplicate: answer.duplicate === true, documentId, answer };
  }

  // Everything that is waiting, in the order of the changes.
  async function sendPending({ limit = 100 } = {}) {
    const waiting = pending();
    const results = [];
    for (const item of waiting.slice(0, limit)) {
      results.push(await pushOne(item.documentId));
    }
    const failed = results.filter(result => !result.ok);
    return Object.freeze({
      ok: failed.length === 0,
      attempted: results.length,
      sent: results.filter(result => result.ok && result.status !== 'conflict').length,
      conflicts: results.filter(result => result.status === 'conflict' || result.status === 'conflict_pending').length,
      failed: failed.length,
      results: Object.freeze(results),
      status: status(),
    });
  }

  // Verify the actual selected bytes and revision, including after a lost response. The
  // existing resolve RPC is not token-idempotent: a retry can answer `no_conflict`.
  async function resolveConflict({ documentId, choice }) {
    const state = docs.read();
    const doc = state.ok && state.store.documents.find(item => item.id === documentId);
    if (!doc || !doc.conflict || doc.conflict.resolvedAt) return { ok: false, status: 'no_conflict' };
    if (choice !== 'local' && choice !== 'remote') return { ok: false, status: 'invalid_choice' };
    const localVersion = state.store.versions.find(v => v.id === doc.conflict.localVersionId && v.docId === doc.id);
    const remoteVersion = state.store.versions.find(v => v.id === doc.conflict.remoteVersionId && v.docId === doc.id);
    const chosenVersion = choice === 'local' ? localVersion : remoteVersion;
    const unchanged = current => current && current.html === localVersion?.html && current.title === localVersion?.title &&
      current.contentHash === localVersion?.contentHash && current.conflict?.localVersionId === doc.conflict.localVersionId &&
      current.conflict?.remoteVersionId === doc.conflict.remoteVersionId && !current.conflict?.resolvedAt;
    if (!localVersion || !remoteVersion || !unchanged(doc)) return { ok: false, status: 'local_version_changed' };
    let confirmed = null;
    if (doc.remoteId) {
      if (!Number.isInteger(doc.remoteRevision) || doc.remoteRevision < 1) return { ok: false, status: 'refused', reason: 'invalid_server_revision' };
      try {
        const answer = await rpc('sync_local_document_resolve_checked', {
          p_document_id: doc.remoteId,
          p_choice: choice === 'local' ? 'device' : 'server',
          p_revision: doc.remoteRevision,
          p_server_html: remoteVersion.html, p_server_hash: remoteVersion.contentHash, p_title: remoteVersion.title,
          p_device_html: localVersion.html, p_device_hash: localVersion.contentHash, p_device_title: localVersion.title,
        });
        const expected = choice === 'local' ? 'kept_device' : 'kept_server';
        if (!answer || answer.ok !== true || ![expected, 'no_conflict'].includes(answer.status)) {
          return { ok: false, status: 'refused', reason: 'invalid_server_confirmation' };
        }
        // Never interpret `no_conflict` as proof by itself: another device could have chosen
        // differently. Verify the exact selected version and the expected revision instead.
        const listing = await rpc('sync_local_document_list', { p_org_id: scope.organizationId, p_cabinet_id: scope.cabinetId, p_include_html: true });
        const row = Array.isArray(listing?.documents) ? listing.documents.find(item => item.document_id === doc.remoteId && item.client_doc_id === doc.id) : null;
        const revision = doc.remoteRevision + (choice === 'local' ? 1 : 0);
        if (!listing?.ok || !row || row.deleted !== false || row.has_conflict !== false || row.revision !== revision ||
            row.html !== chosenVersion.html || row.content_hash !== chosenVersion.contentHash || row.title !== chosenVersion.title) {
          return { ok: false, status: 'refused', reason: 'resolution_not_verified' };
        }
        confirmed = row;
      } catch (error) {
        return { ok: false, status: 'network_error', reason: error?.message || 'network_error' };
      }
    }
    if (!unchanged(documents().find(item => item.id === documentId))) return { ok: false, status: 'local_version_changed' };
    const resolved = docs.resolveConflict({ documentId, choice });
    if (!resolved.ok) return { ok: false, status: 'refused', reason: resolved.reason };
    if (confirmed) {
      const noted = docs.noteRemoteCopy({ documentId, remoteId: confirmed.document_id, remoteRevision: confirmed.revision,
        remoteHash: confirmed.content_hash, remoteTitle: confirmed.title });
      if (!noted.ok) return { ok: false, status: 'record_failed', reason: noted.reason };
      dropEntry(documentId);
      return { ok: true, status: choice === 'local' ? 'kept_device' : 'kept_server' };
    }
    if (choice === 'remote') { dropEntry(documentId); return { ok: true, status: 'kept_server' }; }
    return pushOne(documentId);
  }

  // Deleting is the one operation that cannot be repeated from the text, so it is refused when
  // the server holds a newer revision. The document stays on the computer until the delete is
  // accepted, and the queue entry goes with it.
  async function deleteEverywhere(documentId) {
    const doc = documents().find(item => item.id === documentId);
    if (!doc) return { ok: false, status: 'not_found' };
    if (doc.conflict && !doc.conflict.resolvedAt) return { ok: false, status: 'conflict', reason: 'conflict_pending' };
    if (doc.serverDeleted && !doc.serverDeleted.resolvedAt) {
      return { ok: false, status: 'server_deleted', reason: 'server_deleted_local_changed' };
    }
    let alreadyDeletedOnServer = false;
    if (doc.remoteId) {
      if (!Number.isInteger(doc.remoteRevision) || doc.remoteRevision < 1) return { ok: false, status: 'refused', reason: 'invalid_server_revision' };
      let answer = null;
      try {
        answer = await rpc('sync_local_document_delete_checked', { p_document_id: doc.remoteId, p_revision: doc.remoteRevision });
      } catch (error) {
        return { ok: false, status: 'network_error', reason: error?.message || 'network_error' };
      }
      if (answer && answer.ok === false && answer.status === 'conflict') {
        return { ok: false, status: 'conflict', reason: 'newer_version_exists', revision: answer.revision ?? null };
      }
      if (!answer || answer.ok !== true || answer.status !== 'deleted' || answer.revision !== doc.remoteRevision) {
        return { ok: false, status: 'refused', reason: 'invalid_server_confirmation' };
      }
      alreadyDeletedOnServer = answer.already_deleted === true;
    }
    // The confirmation applies to the snapshot at the start, not edits or
    // conflicts that appeared while the network request was in flight, nor unacknowledged
    // local edits discovered when a lost delete response is retried (`already_deleted`).
    const current = documents().find(item => item.id === documentId);
    const changedInFlight = !current || current.revision !== doc.revision || current.html !== doc.html || current.title !== doc.title ||
      current.contentHash !== doc.contentHash || current.remoteId !== doc.remoteId || current.remoteRevision !== doc.remoteRevision ||
      JSON.stringify(current.conflict || null) !== JSON.stringify(doc.conflict || null);
    const hadUnsyncedEdits = Boolean(
      alreadyDeletedOnServer && current &&
      (current.contentHash !== current.remoteHash || typeof current.remoteTitle !== 'string' || current.title !== current.remoteTitle),
    );
    if (changedInFlight || hadUnsyncedEdits) {
      if (doc.remoteId && current) {
        docs.markServerDeleted?.({
          documentId,
          remoteId: doc.remoteId,
          remoteRevision: doc.remoteRevision,
          reason: 'server_deleted_local_changed',
        });
      }
      return { ok: false, status: 'local_version_changed', reason: doc.remoteId ? 'server_deleted_local_changed' : 'local_version_changed' };
    }
    const local = docs.deleteDocument(documentId);
    if (!local.ok) return { ok: false, status: 'refused', reason: local.reason };
    dropEntry(documentId);
    return { ok: true, status: 'deleted' };
  }

  // Explicit user-driven recovery when the server copy was confirmed deleted while local edits
  // exist. Re-identifies the local copy under a deterministic crash-safe ID before touching the
  // network so a dropped connection or restart never creates duplicate cloud documents.
  async function recoverDeletedDocument(documentId, { syncNow = true } = {}) {
    const doc = documents().find(item => item.id === documentId);
    if (!doc) return { ok: false, status: 'not_found', documentId };
    if (doc.conflict && !doc.conflict.resolvedAt) return { ok: false, status: 'conflict_pending', documentId };
    if (!doc.serverDeleted || doc.serverDeleted.resolvedAt) return { ok: false, status: 'not_server_deleted', documentId };

    const reidentified = docs.reidentifyDeletedDocument?.({ documentId });
    if (!reidentified || !reidentified.ok) {
      return { ok: false, status: 'record_failed', reason: reidentified?.reason || 'write_failed', documentId };
    }
    const recoveredDoc = reidentified.document;
    const recoveryToken = syncTokenFor({
      documentId: recoveredDoc.id,
      contentHash: recoveredDoc.contentHash,
      baseRevision: 0,
      title: recoveredDoc.title,
    });
    const nextJournal = entries()
      .filter(item => item.documentId !== documentId && item.documentId !== recoveredDoc.id)
      .concat([{
        documentId: recoveredDoc.id,
        token: recoveryToken,
        contentHash: recoveredDoc.contentHash,
        title: recoveredDoc.title,
        baseRevision: 0,
        attempts: 0,
        lastTriedAt: null,
        lastError: null,
      }]);
    const journalSaved = saveEntries(nextJournal);
    if (!journalSaved.ok) {
      return { ok: false, status: 'journal_failed', reason: journalSaved.reason, previousDocumentId: documentId, documentId: recoveredDoc.id };
    }
    if (!syncNow) {
      return { ok: true, status: 'recovered_local', previousDocumentId: documentId, documentId: recoveredDoc.id, token: recoveryToken };
    }
    const pushed = await pushOne(recoveredDoc.id);
    if (!pushed.ok) {
      return {
        ok: false,
        status: pushed.status,
        reason: pushed.reason || pushed.status,
        previousDocumentId: documentId,
        documentId: recoveredDoc.id,
        token: recoveryToken,
        localRecovered: true,
      };
    }
    return {
      ok: true,
      status: 'recovered',
      duplicate: pushed.duplicate === true,
      previousDocumentId: documentId,
      documentId: recoveredDoc.id,
      serverDocumentId: pushed.answer?.document_id || null,
      revision: pushed.answer?.revision ?? 1,
    };
  }

  // Explicit user-confirmed removal of the local copy after the cloud copy was already deleted.
  function discardDeletedDocument(documentId, { expectedRevision = null } = {}) {
    const doc = documents().find(item => item.id === documentId);
    if (!doc) return { ok: false, status: 'not_found' };
    if (doc.conflict && !doc.conflict.resolvedAt) return { ok: false, status: 'conflict_pending' };
    if (!doc.serverDeleted || doc.serverDeleted.resolvedAt) return { ok: false, status: 'not_server_deleted' };
    if (expectedRevision !== null && doc.revision !== expectedRevision) {
      return { ok: false, status: 'local_version_changed', reason: 'local_version_changed' };
    }
    const deleted = docs.deleteDocument(documentId);
    if (!deleted.ok) return { ok: false, status: 'record_failed', reason: deleted.reason };
    dropEntry(documentId);
    return { ok: true, status: 'discarded' };
  }

  // After a restart the same work must be resumed, not repeated: `pending()` is rebuilt from
  // the documents, and the journal only adds what was already tried.
  return Object.freeze({
    syncTokenFor,
    pending,
    status,
    pushOne,
    sendPending,
    resolveConflict,
    deleteEverywhere,
    recoverDeletedDocument,
    discardDeletedDocument,
    journal: entries,
  });
}
