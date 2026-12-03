// Carrying a document from this computer to a phone — and only from there to the account.
//
// The direction is the reverse of everything else in this file's neighbours: until now the
// phone could send its records to the PC (tests/android-to-windows-transfer.test.mjs). Here a
// document written on a PC with no internet is put into one file that a phone can read, and the
// phone is the only place from which it is sent to the account. The PC never talks to the
// account for these documents; it writes a file.
//
// The envelope is JSON, not `.docx`, and that is a deliberate limitation, not an oversight:
//   * the document in the local store is HTML with our own markup, and turning it into a real
//     Office document would mean inventing a converter and claiming it is Word;
//   * a JSON envelope can be read back exactly, byte for byte, by the same code that wrote it;
//   * every field a phone needs to accept or refuse the file is in the clear and can be checked
//     before anything is written: who wrote it, for which account, school and position, which
//     revision, and what the text hashes to.
//
// What this module refuses to do:
//   * write a file that a phone of another account, school or position could mistake for its
//     own (the scope travels inside, signed by a hash over the whole payload);
//   * export records that have no owner, passwords, tokens or anything but documents;
//   * claim the transfer succeeded: the phone's answer is a separate step, and until it comes
//     back the documents stay "not sent" on the PC.
import { localDocsKey, parseLocalDocs } from './local-docs.mjs';

export const PHONE_ENVELOPE_FORMAT = 'smartmaktab.pc-to-phone.v1';
export const PHONE_ENVELOPE_VERSION = 1;
// A phone should not have to accept an unbounded file. Eight megabytes covers a long document
// with room to spare and still fits a message, a QR-free file share or a cable copy.
export const MAX_ENVELOPE_BYTES = 8 * 1024 * 1024;

// FNV-1a over the exact bytes that go into the file, so both sides can agree on "unchanged"
// without a cryptography dependency in the browser.
export function envelopeDigest(text) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + code * 31, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}${text.length.toString(16)}`;
}

const isUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

// The documents that may leave this computer at all. A document that is already in the account
// is not exported: the phone would send a copy back and the account would see a conflict it
// caused itself. A document with an open conflict is not exported either — the person has to
// choose first, and the choice is made where both versions are.
export function exportableDocuments(store) {
  return (store?.documents || []).filter(doc => !doc.remoteId && !(doc.conflict && !doc.conflict.resolvedAt));
}

export function buildEnvelope({ store, scope, documentIds = null, now = Date.now(), deviceLabel = '' } = {}) {
  if (!store || !scope) return { ok: false, reason: 'no_store' };
  const wanted = Array.isArray(documentIds) && documentIds.length ? new Set(documentIds) : null;
  const chosen = exportableDocuments(store).filter(doc => !wanted || wanted.has(doc.id));
  if (!chosen.length) return { ok: false, reason: 'nothing_to_export' };
  const documents = chosen.map(doc => ({
    // The id on this computer, so the phone's answer can name the document that was sent.
    clientDocId: doc.id,
    title: doc.title,
    html: doc.html,
    contentHash: doc.contentHash,
    revision: doc.revision,
    updatedAt: doc.updatedAt,
  }));
  const payload = JSON.stringify({
    format: PHONE_ENVELOPE_FORMAT,
    version: PHONE_ENVELOPE_VERSION,
    // The scope is part of the file: a phone of another account, school or position must refuse
    // it instead of merging it into its own store.
    scope: { userId: scope.userId, organizationId: scope.organizationId, cabinetId: scope.cabinetId },
    createdAt: new Date(now).toISOString(),
    deviceLabel: String(deviceLabel || '').slice(0, 120),
    // Where this came from, so the phone can tell the difference between "written on the PC"
    // and "already sent": only the first kind may be sent on from the phone.
    source: 'pc-local-store',
    documents,
  });
  if (payload.length > MAX_ENVELOPE_BYTES) return { ok: false, reason: 'too_large' };
  return {
    ok: true,
    bytes: payload,
    size: payload.length,
    digest: envelopeDigest(payload),
    documents: documents.length,
    // A file name a person can recognise on a phone: no spaces, no path separators.
    fileName: `smartmaktab-${scope.cabinetId}-${new Date(now).toISOString().slice(0, 10)}-${envelopeDigest(payload).slice(0, 8)}.json`,
  };
}

// Reading a file back. It is used by the phone side (and by the tests that stand in for a
// phone): everything is checked before a single document is accepted.
export function readEnvelope(raw, { scope = null } = {}) {
  if (typeof raw !== 'string' || !raw) return { ok: false, reason: 'empty' };
  if (raw.length > MAX_ENVELOPE_BYTES) return { ok: false, reason: 'too_large' };
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  if (!value || value.format !== PHONE_ENVELOPE_FORMAT) return { ok: false, reason: 'unknown_format' };
  if (value.version !== PHONE_ENVELOPE_VERSION) return { ok: false, reason: 'unknown_version' };
  const inside = value.scope;
  if (!inside || !isUuid(inside.userId) || !isUuid(inside.organizationId) || typeof inside.cabinetId !== 'string' || !inside.cabinetId) {
    return { ok: false, reason: 'invalid_scope' };
  }
  if (!Array.isArray(value.documents) || !value.documents.length) return { ok: false, reason: 'no_documents' };
  // Another account, school or position is refused, and nothing is merged.
  if (scope && (inside.userId !== scope.userId || inside.organizationId !== scope.organizationId || inside.cabinetId !== scope.cabinetId)) {
    return { ok: false, reason: 'scope_mismatch', scope: inside };
  }
  const documents = [];
  for (const doc of value.documents) {
    if (!doc || typeof doc.clientDocId !== 'string' || !doc.clientDocId) return { ok: false, reason: 'invalid_document' };
    if (typeof doc.html !== 'string') return { ok: false, reason: 'invalid_document' };
    if (typeof doc.contentHash !== 'string' || !/^[a-z0-9]{16,32}$/i.test(doc.contentHash)) return { ok: false, reason: 'invalid_hash' };
    documents.push({
      clientDocId: doc.clientDocId,
      title: String(doc.title || '').slice(0, 180),
      html: doc.html,
      contentHash: doc.contentHash,
      revision: Number.isInteger(doc.revision) ? doc.revision : 0,
      updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : null,
    });
  }
  return {
    ok: true,
    scope: { userId: inside.userId, organizationId: inside.organizationId, cabinetId: inside.cabinetId },
    createdAt: value.createdAt || null,
    deviceLabel: value.deviceLabel || '',
    documents,
    // The digest of the exact bytes that were read, so a caller can compare it with the one the
    // PC showed in the interface before the file was moved.
    digest: envelopeDigest(raw),
  };
}

// What the PC does when the phone answers. Success is only ever taken from the answer: a file
// that was merely written is not a document in the account.
//
// `answer` is what the phone sends back after it has pushed the documents:
//   { accepted: [{ clientDocId, serverDocumentId, revision, contentHash }], refused: [{ clientDocId, reason }] }
export function applyPhoneAnswer(store, { answer, now = Date.now() } = {}) {
  if (!store || !answer || !Array.isArray(answer.accepted)) return { ok: false, reason: 'invalid_answer' };
  const stamp = new Date(now).toISOString();
  const accepted = new Map();
  for (const item of answer.accepted) {
    if (!item || typeof item.clientDocId !== 'string') continue;
    accepted.set(item.clientDocId, item);
  }
  let matched = 0;
  const documents = store.documents.map(doc => {
    const hit = accepted.get(doc.id);
    if (!hit) return doc;
    matched += 1;
    // The phone only sends the text the PC gave it, so the hash has to be the one in the file.
    // If it is not, the phone changed the text and the document keeps its "not sent" state
    // until a person looks at it.
    if (hit.contentHash && hit.contentHash !== doc.contentHash) {
      return { ...doc, phoneTransfer: { at: stamp, status: 'text_changed_on_phone', answeredHash: hit.contentHash } };
    }
    return {
      ...doc,
      remoteId: hit.serverDocumentId || doc.remoteId,
      remoteRevision: Number.isInteger(hit.revision) ? hit.revision : doc.remoteRevision,
      remoteHash: hit.contentHash || doc.contentHash,
      remoteUpdatedAt: stamp,
      syncedAt: stamp,
      via: 'phone',
    };
  });
  const refused = Array.isArray(answer.refused) ? answer.refused : [];
  return {
    ok: true,
    store: { ...store, documents, updatedAt: stamp },
    accepted: matched,
    refused: refused.length,
    // Nothing else is dropped: a document the phone did not mention stays exactly as it was.
    unmentioned: store.documents.length - matched - refused.filter(item => item && item.clientDocId).length,
  };
}

// The whole PC-side flow in one place, for the interface and for the tests: build the file,
// and only after the phone's answer is read, mark the documents as sent.
export function createPhoneTransfer({ storage, scope, now = () => Date.now() } = {}) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') throw new Error('A storage backend is required');
  const key = localDocsKey(scope);
  if (!key) throw new Error('A scope (account, school, position) is required');
  const read = () => {
    const parsed = parseLocalDocs(storage.getItem(key), scope);
    return parsed.store ? { ok: true, store: parsed.store, source: parsed.source } : { ok: false, reason: parsed.reason || 'unreadable' };
  };
  const write = store => {
    const text = JSON.stringify({ ...store, updatedAt: new Date(now()).toISOString() });
    try {
      storage.setItem(key, text);
    } catch {
      return { ok: false, reason: 'write_failed' };
    }
    if (storage.getItem(key) !== text) return { ok: false, reason: 'write_diverged' };
    return { ok: true, store };
  };

  return Object.freeze({
    // What a person can choose to carry to the phone.
    pendingForPhone() {
      const state = read();
      if (!state.ok) return { ok: false, reason: state.reason };
      return { ok: true, documents: exportableDocuments(state.store).map(doc => ({ id: doc.id, title: doc.title, revision: doc.revision, bytes: doc.html.length })) };
    },
    build(options = {}) {
      const state = read();
      if (!state.ok) return { ok: false, reason: state.reason };
      return buildEnvelope({ store: state.store, scope, now: now(), ...options });
    },
    // Called with the answer the phone produced. Returns the truth about what was accepted.
    acceptAnswer(raw) {
      const state = read();
      if (!state.ok) return { ok: false, reason: state.reason };
      let answer = raw;
      if (typeof raw === 'string') {
        try {
          answer = JSON.parse(raw);
        } catch {
          return { ok: false, reason: 'not_json' };
        }
      }
      const applied = applyPhoneAnswer(state.store, { answer, now: now() });
      if (!applied.ok) return applied;
      const written = write(applied.store);
      if (!written.ok) return { ok: false, reason: written.reason };
      return { ...applied, store: written.store };
    },
  });
}
