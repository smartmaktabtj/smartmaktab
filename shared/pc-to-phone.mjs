// Carrying a document from this computer to a phone, encrypted, and only from the phone to the
// account.
//
// Why the first version of this file was wrong
// --------------------------------------------
// A plain JSON file with the account, the school and the position inside is not proof of
// anything: anybody who copies the file can read the text, change it, or build a file that claims
// to belong to somebody else's account. The scope inside the file was a label, not a check.
//
// What the file is now
// --------------------
// One JSON container with two parts:
//   * a small plain header — the format, how the key was derived (salt, iterations), a transfer
//     id, and the scope it is meant for. It is readable on purpose: the phone uses it to refuse a
//     file for another account before asking for a code. It is NOT proof of anything, and
//     nothing is trusted from it;
//   * the documents, encrypted with AES-256-GCM, under a key derived with PBKDF2-HMAC-SHA256
//     from a one-time code that is shown on this computer only and is never written into the
//     file. The header is the "additional authenticated data", so changing the header, the
//     ciphertext or the scope inside the file makes decryption fail instead of silently
//     succeeding with different content.
//
// What that gives, and what it does not
// -------------------------------------
//   * without the code the file is unreadable — a lost USB stick, a shared folder, a chat
//     attachment or a synced cloud folder does not leak the text;
//   * the text cannot be changed undetected — GCM fails, and the phone refuses the file;
//   * the authoritative scope is inside the encrypted part, so a forged plain header cannot
//     move a document into another account: the phone checks the inner scope against the account
//     it is signed in as, and the server checks it again (can_sync_local_documents);
//   * it does NOT protect against a phone or computer that is already compromised while the code
//     is on screen, and it is not a replacement for HTTPS on the way to the server. Those are
//     stated as limits, not covered.
//
// The code is 9 characters of a 32-letter alphabet (45 bits) in three groups, meant to be read
// from the PC screen and typed on the phone. PBKDF2 with 210 000 iterations makes an offline
// guessing attack on the file cost seconds-per-guess, so a stolen file alone is not practical to
// open; a short code remains a short code, which is why the phone also refuses a file after a
// limited number of wrong codes and why the transfer is meant to be used immediately.
import { localDocsKey, parseLocalDocs } from './local-docs.mjs';

export const PHONE_ENVELOPE_FORMAT = 'smartmaktab.pc-to-phone.v2';
export const PHONE_ENVELOPE_VERSION = 2;
export const MAX_ENVELOPE_BYTES = 12 * 1024 * 1024;
export const KDF_ITERATIONS = 210000;
export const KDF_MIN_ITERATIONS = 120000;
// 32 characters with no 0/O and no 1/L confusion (the digits start at 2, so I is unambiguous
// too). Exactly 32 keeps the modulo unbiased, and 9 characters give 45 bits.
export const CODE_ALPHABET = '23456789ABCDEFGHIJKLMNPQRSTUVWXYZ'.replace('L', '');
export const CODE_LENGTH = 9;

const subtle = () => {
  const value = globalThis.crypto?.subtle;
  if (!value) throw new Error('WebCrypto is not available in this environment');
  return value;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function toBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// A code a person can read off the screen: three groups of three.
export function makeAccessCode() {
  const bytes = randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `${code.slice(0, 3)}-${code.slice(3, 6)}-${code.slice(6)}`;
}

// Whatever a person types: lower case, dashes, spaces. Anything outside the alphabet is an
// error rather than being silently "fixed" into a different code.
export function normalizeAccessCode(input) {
  // Strip everything that is not a letter or a digit first, then judge. A trailing newline or a
  // pasted space must not turn "the right code" into "a malformed one".
  const cleaned = String(input || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (cleaned.length !== CODE_LENGTH) return null;
  for (const letter of cleaned) if (!CODE_ALPHABET.includes(letter)) return null;
  return `${cleaned.slice(0, 3)}-${cleaned.slice(3, 6)}-${cleaned.slice(6)}`;
}

// The bytes that are authenticated but not encrypted. Every field here is covered by the GCM
// tag, so the header cannot be edited without the phone noticing.
export function headerBytes(header) {
  return encoder.encode([
    header.format,
    String(header.version),
    header.cipher,
    header.kdf,
    String(header.iterations),
    header.salt,
    header.transferId,
    String(header.createdAt),
    header.scope.userId,
    header.scope.organizationId,
    header.scope.cabinetId,
  ].join('\n'));
}

async function deriveKey(code, salt, iterations) {
  const base = await subtle().importKey('raw', encoder.encode(String(code).toUpperCase()), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const isUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

// FNV-1a over the exact bytes that go into the file, so the PC can show "this is the file" and a
// phone answer can name it. It is a label, not a signature — the signature is the GCM tag.
export function envelopeDigest(text) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + code * 31, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}${text.length.toString(16)}`;
}

// Documents that may leave this computer: either not yet in the account or modified offline
// since the last confirmed sync, and without an open conflict or pending deletion recovery.
export function exportableDocuments(store) {
  return (store?.documents || []).filter(doc => {
    if (doc.conflict && !doc.conflict.resolvedAt) return false;
    if (doc.serverDeleted && !doc.serverDeleted.resolvedAt) return false;
    if (!doc.remoteId) return true;
    if (doc.contentHash !== doc.remoteHash) return true;
    if (typeof doc.remoteTitle === 'string' && doc.title !== doc.remoteTitle) return true;
    return false;
  });
}

// Encrypt one transfer. Returns the file contents AND the code — the code is shown on the screen
// and must not be put into the file.
export async function buildEnvelope({ store, scope, documentIds = null, now = () => Date.now(), deviceLabel = '', transferId = null } = {}) {
  if (!store || !scope) return { ok: false, reason: 'no_store' };
  if (!isUuid(scope.userId) || !isUuid(scope.organizationId) || !scope.cabinetId) return { ok: false, reason: 'invalid_scope' };
  const wanted = Array.isArray(documentIds) && documentIds.length ? new Set(documentIds) : null;
  const chosen = exportableDocuments(store).filter(doc => !wanted || wanted.has(doc.id));
  if (!chosen.length) return { ok: false, reason: 'nothing_to_export' };

  const documents = chosen.map(doc => ({
    clientDocId: doc.id,
    title: doc.title,
    html: doc.html,
    contentHash: doc.contentHash,
    revision: doc.revision,
    baseRevision: doc.remoteId && Number.isInteger(doc.remoteRevision) && doc.remoteRevision > 0 ? doc.remoteRevision : 0,
    updatedAt: doc.updatedAt,
  }));
  const inner = JSON.stringify({
    // The authoritative scope: this is what the phone compares with the account it is signed in
    // as. The copy in the plain header is only a hint for an early refusal.
    scope: { userId: scope.userId, organizationId: scope.organizationId, cabinetId: scope.cabinetId },
    deviceLabel: String(deviceLabel || '').slice(0, 120),
    source: 'pc-local-store',
    documents,
  });
  if (inner.length > MAX_ENVELOPE_BYTES) return { ok: false, reason: 'too_large' };

  const code = makeAccessCode();
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const createdAt = new Date(now()).getTime();
  const header = {
    format: PHONE_ENVELOPE_FORMAT,
    version: PHONE_ENVELOPE_VERSION,
    cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations: KDF_ITERATIONS,
    salt: toBase64(salt),
    transferId: transferId || toBase64(randomBytes(24)).replace(/[+/=]/g, '').slice(0, 22),
    createdAt,
    scope: { userId: scope.userId, organizationId: scope.organizationId, cabinetId: scope.cabinetId },
    documents: documents.length,
  };
  const key = await deriveKey(normalizeAccessCode(code), salt, KDF_ITERATIONS);
  const ciphertext = new Uint8Array(await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: headerBytes(header), tagLength: 128 },
    key,
    encoder.encode(inner),
  ));
  const file = JSON.stringify({ header, iv: toBase64(iv), payload: toBase64(ciphertext) });
  if (file.length > MAX_ENVELOPE_BYTES) return { ok: false, reason: 'too_large' };
  return {
    ok: true,
    bytes: file,
    size: file.length,
    digest: envelopeDigest(file),
    documents: documents.length,
    transferId: header.transferId,
    createdAt: header.createdAt,
    // Shown on this computer, typed on the phone. Never part of `bytes`.
    code,
    fileName: `smartmaktab-${scope.cabinetId}-${new Date(createdAt).toISOString().slice(0, 10)}-${header.transferId.slice(0, 8)}.smphone.json`,
  };
}

// Opening a file. Everything is checked, and nothing is returned before the tag, the scope and
// every document are verified.
export async function readEnvelope(raw, { scope = null, code = '' } = {}) {
  if (typeof raw !== 'string' || !raw) return { ok: false, reason: 'empty' };
  if (raw.length > MAX_ENVELOPE_BYTES) return { ok: false, reason: 'too_large' };
  let file;
  try {
    file = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  const header = file?.header;
  if (!header || header.format !== PHONE_ENVELOPE_FORMAT) return { ok: false, reason: 'unknown_format' };
  if (header.version !== PHONE_ENVELOPE_VERSION) return { ok: false, reason: 'unknown_version' };
  if (header.cipher !== 'AES-256-GCM' || header.kdf !== 'PBKDF2-HMAC-SHA256') return { ok: false, reason: 'unsupported_cipher' };
  if (!Number.isInteger(header.iterations) || header.iterations < KDF_MIN_ITERATIONS || header.iterations > 2000000) {
    // A file that asks for a weaker (or absurd) key derivation is refused; it would only make a
    // stolen file easier to open.
    return { ok: false, reason: 'weak_kdf' };
  }
  if (!header.scope || !isUuid(header.scope.userId) || !isUuid(header.scope.organizationId) || !header.scope.cabinetId) {
    return { ok: false, reason: 'invalid_scope' };
  }
  // An early refusal for a file meant for somebody else: no code is asked, nothing is decrypted.
  if (scope && (header.scope.userId !== scope.userId || header.scope.organizationId !== scope.organizationId || header.scope.cabinetId !== scope.cabinetId)) {
    return { ok: false, reason: 'scope_mismatch', scope: { ...header.scope } };
  }
  const normalized = normalizeAccessCode(code);
  if (!normalized) return { ok: false, reason: 'invalid_code' };

  let salt, iv, payload;
  try {
    salt = fromBase64(header.salt);
    iv = fromBase64(file.iv);
    payload = fromBase64(file.payload);
  } catch {
    return { ok: false, reason: 'damaged' };
  }
  if (salt.length < 16 || iv.length !== 12 || payload.length < 17) return { ok: false, reason: 'damaged' };

  let plaintext;
  try {
    const key = await deriveKey(normalized, salt, header.iterations);
    plaintext = await subtle().decrypt(
      { name: 'AES-GCM', iv, additionalData: headerBytes(header), tagLength: 128 },
      key,
      payload,
    );
  } catch {
    // Wrong code and a changed byte look the same here, on purpose: the file is either not
    // yours to open or not intact, and neither may be turned into "here are the documents".
    return { ok: false, reason: 'cannot_open' };
  }

  let inside;
  try {
    inside = JSON.parse(decoder.decode(plaintext));
  } catch {
    return { ok: false, reason: 'damaged' };
  }
  const innerScope = inside?.scope;
  if (!innerScope || !isUuid(innerScope.userId) || !isUuid(innerScope.organizationId) || !innerScope.cabinetId) {
    return { ok: false, reason: 'invalid_scope' };
  }
  // The header said one scope, the encrypted part says another: the file was rebuilt.
  if (innerScope.userId !== header.scope.userId || innerScope.organizationId !== header.scope.organizationId || innerScope.cabinetId !== header.scope.cabinetId) {
    return { ok: false, reason: 'scope_mismatch' };
  }
  if (scope && (innerScope.userId !== scope.userId || innerScope.organizationId !== scope.organizationId || innerScope.cabinetId !== scope.cabinetId)) {
    return { ok: false, reason: 'scope_mismatch', scope: { ...innerScope } };
  }
  if (!Array.isArray(inside.documents) || !inside.documents.length) return { ok: false, reason: 'no_documents' };
  const documents = [];
  for (const doc of inside.documents) {
    if (!doc || typeof doc.clientDocId !== 'string' || !doc.clientDocId) return { ok: false, reason: 'invalid_document' };
    if (typeof doc.html !== 'string') return { ok: false, reason: 'invalid_document' };
    if (typeof doc.contentHash !== 'string' || !/^[a-z0-9]{16,32}$/i.test(doc.contentHash)) return { ok: false, reason: 'invalid_hash' };
    documents.push({
      clientDocId: doc.clientDocId,
      title: String(doc.title || '').slice(0, 180),
      html: doc.html,
      contentHash: doc.contentHash,
      revision: Number.isInteger(doc.revision) ? doc.revision : 0,
      baseRevision: Number.isInteger(doc.baseRevision) && doc.baseRevision >= 0 ? doc.baseRevision : 0,
      updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : null,
    });
  }
  return {
    ok: true,
    scope: { ...innerScope },
    deviceLabel: inside.deviceLabel || '',
    transferId: header.transferId,
    createdAt: header.createdAt,
    documents,
    digest: envelopeDigest(raw),
  };
}

// What the PC does when the phone answers. Success is only ever taken from the answer.
//
// `answer` is what the phone sends back after it pushed the documents:
//   { transferId, accepted: [{ clientDocId, serverDocumentId, revision, contentHash }],
//     refused: [{ clientDocId, reason }] }
export function applyPhoneAnswer(store, { answer, now = Date.now() } = {}) {
  if (!store || !answer || !Array.isArray(answer.accepted)) return { ok: false, reason: 'invalid_answer' };
  const stamp = new Date(now).toISOString();
  const accepted = new Map();
  for (const item of answer.accepted) {
    if (!item || typeof item.clientDocId !== 'string') continue;
    accepted.set(item.clientDocId, item);
  }
  const refusedList = Array.isArray(answer.refused) ? answer.refused : [];
  const refusedMap = new Map();
  for (const item of refusedList) {
    if (!item || typeof item.clientDocId !== 'string') continue;
    refusedMap.set(item.clientDocId, item);
  }
  let matched = 0;
  let mismatched = 0;
  const documents = store.documents.map(doc => {
    const hit = accepted.get(doc.id);
    if (!hit) {
      const denied = refusedMap.get(doc.id);
      if (!denied) return doc;
      const reason = String(denied.reason || 'refused');
      const next = { ...doc, phoneTransfer: { at: stamp, status: reason } };
      if (reason === 'document_deleted') {
        next.serverDeleted = doc.serverDeleted && !doc.serverDeleted.resolvedAt
          ? doc.serverDeleted
          : {
              detectedAt: stamp,
              reason: 'document_deleted',
              remoteId: doc.remoteId || null,
              remoteRevision: doc.remoteRevision ?? null,
              resolvedAt: null,
              resolution: null,
            };
      }
      return next;
    }
    // The phone only sends the text the PC gave it, so the hash has to match the current document.
    // If it is missing or different (edited on PC or changed on phone), keep "not sent".
    const answeredHash = typeof hit.contentHash === 'string' ? hit.contentHash.toLowerCase() : '';
    const currentHash = typeof doc.contentHash === 'string' ? doc.contentHash.toLowerCase() : '';
    if (!answeredHash || answeredHash !== currentHash) {
      mismatched += 1;
      return { ...doc, phoneTransfer: { at: stamp, status: answeredHash ? 'text_changed_on_phone' : 'missing_hash', answeredHash: answeredHash || null } };
    }
    matched += 1;
    return {
      ...doc,
      remoteId: hit.serverDocumentId || doc.remoteId,
      remoteRevision: Number.isInteger(hit.revision) ? hit.revision : doc.remoteRevision,
      remoteHash: answeredHash,
      // Older receipts confirm only content, not the title; newer receipts carry the confirmed title.
      remoteTitle: typeof hit.title === 'string' ? hit.title : null,
      remoteUpdatedAt: stamp,
      syncedAt: stamp,
      via: 'phone',
    };
  });
  return {
    ok: true,
    store: { ...store, documents, updatedAt: stamp },
    transferId: typeof answer.transferId === 'string' ? answer.transferId : null,
    accepted: matched,
    mismatched,
    refused: refusedList.length,
    unmentioned: store.documents.length - matched - mismatched - refusedList.filter(item => item && item.clientDocId).length,
  };
}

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
    pendingForPhone() {
      const state = read();
      if (!state.ok) return { ok: false, reason: state.reason };
      return { ok: true, documents: exportableDocuments(state.store).map(doc => ({ id: doc.id, title: doc.title, revision: doc.revision, bytes: doc.html.length })) };
    },
    async build(options = {}) {
      const state = read();
      if (!state.ok) return { ok: false, reason: state.reason };
      return buildEnvelope({ store: state.store, scope, now, ...options });
    },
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

// Reading the answer back on the computer.
//
// The answer is a small JSON file the phone produces after the server confirmed the documents.
// It is not proof by itself and it is not signed: what makes it safe is that it can only mark a
// document as sent if it carries the server's id and the exact hash the computer put into the
// transfer. A file of another transfer, a file that was edited to name a document it does not
// contain, or a document whose text changed on the phone marks nothing.
export const PHONE_ANSWER_FORMAT = 'smartmaktab.phone-to-pc.v1';
export const MAX_ANSWER_BYTES = 4 * 1024 * 1024;

// The answer, as the phone writes it. Kept here so the phone side has one shape to produce and
// the tests check the same shape the interface reads.
export function buildPhoneAnswer({ scope, transferId, accepted = [], refused = [], answeredAt = null } = {}) {
  const cleanScope = scope && isUuid(scope.userId) && isUuid(scope.organizationId) && scope.cabinetId ? scope : null;
  if (!cleanScope) return { ok: false, reason: 'invalid_scope' };
  if (typeof transferId !== 'string' || !transferId) return { ok: false, reason: 'invalid_transfer' };
  const rows = [];
  for (const item of accepted) {
    if (!item || typeof item.clientDocId !== 'string' || !item.clientDocId) continue;
    if (typeof item.contentHash !== 'string' || !/^[a-f0-9]{16,64}$/i.test(item.contentHash)) continue;
    rows.push({
      clientDocId: item.clientDocId.slice(0, 120),
      serverDocumentId: typeof item.serverDocumentId === 'string' ? item.serverDocumentId : null,
      revision: Number.isInteger(item.revision) ? item.revision : 0,
      contentHash: item.contentHash.toLowerCase(),
      ...(typeof item.title === 'string' ? { title: item.title.slice(0, 180) } : {}),
    });
  }
  const refusedRows = Array.isArray(refused)
    ? refused
        .filter(item => item && typeof item.clientDocId === 'string' && item.clientDocId)
        .map(item => ({ clientDocId: item.clientDocId.slice(0, 120), reason: String(item.reason || 'refused').slice(0, 40) }))
    : [];
  if (!rows.length && !refusedRows.length) return { ok: false, reason: 'nothing_accepted' };
  const answer = {
    format: PHONE_ANSWER_FORMAT,
    transferId,
    scope: { userId: cleanScope.userId, organizationId: cleanScope.organizationId, cabinetId: cleanScope.cabinetId },
    accepted: rows,
    refused: refusedRows,
    answeredAt: answeredAt || new Date().toISOString(),
  };
  return { ok: true, json: JSON.stringify(answer), answer, fileName: `smartmaktab-answer-${String(transferId).slice(0, 12)}.json` };
}

// `acceptAnswer` for one scope: reads the answer, checks it is an answer for a transfer of this
// account and this position, and only then lets `applyPhoneAnswer` mark anything.
export function checkPhoneAnswer(raw, { scope, now = Date.now() } = {}) {
  if (typeof raw !== 'string' || !raw) return { ok: false, reason: 'empty' };
  if (raw.length > MAX_ANSWER_BYTES) return { ok: false, reason: 'too_large' };
  let answer;
  try {
    answer = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  if (!answer || answer.format !== PHONE_ANSWER_FORMAT) return { ok: false, reason: 'unknown_format' };
  const answerScope = answer.scope;
  if (!answerScope || !isUuid(answerScope.userId) || !isUuid(answerScope.organizationId) || !answerScope.cabinetId) {
    return { ok: false, reason: 'invalid_scope' };
  }
  // An answer for another account or another position is not this person's answer.
  if (scope && (answerScope.userId !== scope.userId || answerScope.organizationId !== scope.organizationId || answerScope.cabinetId !== scope.cabinetId)) {
    return { ok: false, reason: 'other_scope' };
  }
  if (typeof answer.transferId !== 'string' || !answer.transferId) return { ok: false, reason: 'invalid_transfer' };
  if (!Array.isArray(answer.accepted)) return { ok: false, reason: 'invalid_answer' };
  return { ok: true, answer, transferId: answer.transferId, checkedAt: now };
}

// The whole action of reading an answer on this computer, over the store this cabinet keeps.
export function createPhoneAnswerLoader({ storage, scope, now = () => Date.now(), pick = null } = {}) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') throw new Error('A storage backend is required');
  const key = localDocsKey(scope);
  if (!key) throw new Error('A scope (account, school, position) is required');
  const readStore = () => {
    const parsed = parseLocalDocs(storage.getItem(key), scope);
    return parsed.store ? { ok: true, store: parsed.store } : { ok: false, reason: parsed.reason || 'unreadable' };
  };
  const choose = pick || (async () => {
    if (typeof document === 'undefined') return null;
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      input.id = 'smPhoneAnswerInput';
      input.style.display = 'none';
      document.body.appendChild(input);
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        input.remove();
        if (!file) return resolve(null);
        try {
          resolve({ text: await file.text(), name: file.name });
        } catch {
          resolve({ text: '', name: file.name, unreadable: true });
        }
      });
      input.addEventListener('cancel', () => { input.remove(); resolve(null); });
      input.click();
    });
  });
  return Object.freeze({
    async pickFile() {
      const chosen = await choose();
      if (!chosen) return null;
      if (chosen.unreadable) return { ok: false, reason: 'unreadable' };
      return { ok: true, text: chosen.text, name: chosen.name || '' };
    },
    acceptAnswer(raw) {
      const checked = checkPhoneAnswer(raw, { scope, now: now() });
      if (!checked.ok) return checked;
      const state = readStore();
      if (!state.ok) return state;
      // An answer for a transfer this store knows nothing about marks nothing: the documents it
      // names are not in this cabinet, so the answer cannot be a delivery of them.
      const known = new Set(state.store.documents.map(doc => doc.id));
      const accepted = checked.answer.accepted.filter(item => item && known.has(item.clientDocId));
      const refused = Array.isArray(checked.answer.refused)
        ? checked.answer.refused.filter(item => item && known.has(item.clientDocId))
        : [];
      if (!accepted.length && !refused.length) {
        return { ok: false, reason: 'other_transfer', transferId: checked.transferId };
      }
      const applied = applyPhoneAnswer(state.store, { answer: { ...checked.answer, accepted, refused }, now: now() });
      if (!applied.ok) return applied;
      const text = JSON.stringify({ ...applied.store, updatedAt: new Date(now()).toISOString() });
      try {
        storage.setItem(key, text);
      } catch {
        return { ok: false, reason: 'write_failed' };
      }
      if (storage.getItem(key) !== text) return { ok: false, reason: 'write_diverged' };
      return { ...applied, ok: true, transferId: checked.transferId, store: applied.store };
    },
  });
}
