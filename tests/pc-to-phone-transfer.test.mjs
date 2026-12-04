// PC → phone → account, in that order, with the account only ever reached from the phone.
//
// The PC writes one file; the phone reads it, sends the documents to the account and answers.
// These tests check the four things that make that safe:
//   * the file names the account, the school and the position, and a phone of another scope
//     refuses it instead of merging it;
//   * only documents that are not in the account and have no open conflict are carried, so the
//     phone cannot send a copy of something that is already there;
//   * the text is not changed on the way, and a phone that changed it is not believed;
//   * "sent" is only ever what the phone's answer says: writing a file is not sending.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalDocs } from '../shared/local-docs.mjs';
import { buildEnvelope, readEnvelope, applyPhoneAnswer, buildPhoneAnswer, createPhoneAnswerLoader, createPhoneTransfer, envelopeDigest, makeAccessCode, normalizeAccessCode, MAX_ENVELOPE_BYTES, PHONE_ENVELOPE_FORMAT } from '../shared/pc-to-phone.mjs';

const SCOPE = Object.freeze({
  userId: '33333333-3333-4333-8333-33333333300a',
  organizationId: '11111111-1111-4111-8111-111111111001',
  cabinetId: 'school-teacher',
});
const OTHER_ACCOUNT = Object.freeze({ ...SCOPE, userId: '44444444-4444-4444-8444-44444444400b' });
const OTHER_SCHOOL = Object.freeze({ ...SCOPE, organizationId: '22222222-2222-4222-8222-222222222002' });
const OTHER_POSITION = Object.freeze({ ...SCOPE, cabinetId: 'school-director' });

function memoryStorage() {
  const map = new Map();
  return { map, getItem: key => (map.get(key) ?? null), setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) };
}

function withDocuments() {
  const storage = memoryStorage();
  const docs = createLocalDocs({ storage, scope: SCOPE });
  const first = docs.createDocument({ title: 'Дарси 1', html: '<p>якум</p>' }).document;
  const second = docs.createDocument({ title: 'Дарси 2', html: '<p>дуюм</p>' }).document;
  return { storage, docs, first, second };
}

test('the file records the account, the school and the position it belongs to', async () => {
  const { docs } = withDocuments();
  const envelope = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  assert.equal(envelope.ok, true);
  const read = await readEnvelope(envelope.bytes, { code: envelope.code });
  assert.equal(read.ok, true);
  assert.deepEqual(read.scope, SCOPE);
  assert.equal(read.documents.length, 2);
  assert.equal(read.documents[0].html, '<p>якум</p>');
  assert.match(envelope.fileName, /^smartmaktab-school-teacher-\d{4}-\d{2}-\d{2}-[A-Za-z0-9]{8}\.smphone\.json$/);
});

test('a phone of another account, another school or another position refuses the file and merges nothing', async () => {
  const { docs } = withDocuments();
  const { bytes, code } = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  for (const [label, scope] of [['account', OTHER_ACCOUNT], ['school', OTHER_SCHOOL], ['position', OTHER_POSITION]]) {
    const read = await readEnvelope(bytes, { scope, code });
    assert.equal(read.ok, false, `another ${label} must refuse the file`);
    assert.equal(read.reason, 'scope_mismatch');
    assert.equal(read.documents, undefined, 'and receives no documents to merge');
  }
  // The same account, school and position accepts it.
  assert.equal((await readEnvelope(bytes, { scope: SCOPE, code })).ok, true);
});

test('a document that is already in the account, or has an open conflict, is not carried', async () => {
  const { docs, first } = withDocuments();
  docs.noteRemoteCopy({ documentId: first.id, remoteId: 'srv-1', remoteHash: first.contentHash, remoteRevision: 1 });
  const envelope = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  assert.equal(envelope.documents, 1, 'only the document that exists nowhere else');
  const opened = await readEnvelope(envelope.bytes, { code: envelope.code });
  assert.equal(opened.documents[0].title, 'Дарси 2');

  // A document with two versions waiting for a person is not exported either.
  docs.startConflict({ documentId: opened.documents[0].clientDocId, remoteHtml: '<p>аз система</p>' });
  assert.equal((await buildEnvelope({ store: docs.read().store, scope: SCOPE })).reason, 'nothing_to_export');
});

test('the file cannot be read as something else, and a truncated or edited file is refused', async () => {
  const { docs } = withDocuments();
  const { bytes, code } = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  assert.equal((await readEnvelope('')).reason, 'empty');
  assert.equal((await readEnvelope('{', { code })).reason, 'not_json');
  assert.equal((await readEnvelope('{"format":"something.else"}', { code })).reason, 'unknown_format');
  assert.equal((await readEnvelope(JSON.stringify({ header: { format: PHONE_ENVELOPE_FORMAT, version: 99 } }), { code })).reason, 'unknown_version');
  // An edited file changes its digest, which is what the PC shows before the file is moved.
  const edited = bytes.replace('"payload":"', '"payload":"AAAA');
  assert.notEqual(envelopeDigest(edited), envelopeDigest(bytes));
  // And a file over the limit is refused instead of being half-read.
  assert.equal((await readEnvelope('x'.repeat(MAX_ENVELOPE_BYTES + 1), { code })).reason, 'too_large');
});

test('the phone sending the documents and answering is what marks them as sent — a written file alone is not enough', async () => {
  const { storage, docs, first, second } = withDocuments();
  const transfer = createPhoneTransfer({ storage, scope: SCOPE });
  const before = docs.documents();
  assert.deepEqual(before.map(doc => doc.remoteId), [null, null]);

  const built = await transfer.build({ documentIds: [first.id] });
  assert.equal(built.ok, true, `the file is built: ${built.reason || ''}`);
  assert.equal(built.documents, 1);
  // Nothing changed merely because the file was built.
  assert.deepEqual(docs.documents().map(doc => doc.remoteId), [null, null]);

  // The phone sends it and answers with what the account gave back.
  const applied = transfer.acceptAnswer(JSON.stringify({
    accepted: [{ clientDocId: first.id, serverDocumentId: 'srv-1', revision: 1, contentHash: first.contentHash }],
    refused: [],
  }));
  assert.equal(applied.ok, true);
  assert.equal(applied.accepted, 1);
  const after = docs.documents();
  const sent = after.find(doc => doc.id === first.id);
  assert.equal(sent.remoteId, 'srv-1');
  assert.equal(sent.remoteRevision, 1);
  assert.equal(sent.remoteHash, first.contentHash);
  assert.equal(sent.via, 'phone', 'the record says it went by phone');
  // The second document was not mentioned by the phone, and it is untouched.
  assert.equal(after.find(doc => doc.id === second.id).remoteId, null);
});

test('a phone that changed the text is not believed, and the document stays unsent', async () => {
  const { storage, docs, first } = withDocuments();
  const transfer = createPhoneTransfer({ storage, scope: SCOPE });
  const built = await transfer.build({ documentIds: [first.id] });
  assert.equal(built.ok, true);
  const applied = transfer.acceptAnswer({
    accepted: [{ clientDocId: first.id, serverDocumentId: 'srv-1', revision: 1, contentHash: 'ffffffffffffffff' }],
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.accepted, 0, 'mismatched hash is not counted as accepted');
  assert.equal(applied.mismatched, 1);
  const doc = docs.documents().find(item => item.id === first.id);
  assert.equal(doc.remoteId, null, 'a changed text is not marked as the one in the account');
  assert.equal(doc.phoneTransfer.status, 'text_changed_on_phone');

  const missingHash = transfer.acceptAnswer({
    accepted: [{ clientDocId: first.id, serverDocumentId: 'srv-1', revision: 1 }],
  });
  assert.equal(missingHash.ok, true);
  assert.equal(missingHash.accepted, 0, 'missing hash must not mark the document as sent');
  assert.equal(missingHash.mismatched, 1);
  assert.equal(docs.documents().find(item => item.id === first.id).remoteId, null);
});

test('a refused-only answer (e.g. all conflicts) builds cleanly and records refusal without marking sent', () => {
  const { storage, docs, first } = withDocuments();
  const built = buildPhoneAnswer({
    scope: SCOPE,
    transferId: 'tr-conflict-1',
    accepted: [],
    refused: [{ clientDocId: first.id, reason: 'conflict' }],
  });
  assert.equal(built.ok, true);
  const loader = createPhoneAnswerLoader({ storage, scope: SCOPE });
  const loaded = loader.acceptAnswer(built.json);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.accepted, 0);
  assert.equal(loaded.refused, 1);
  const doc = docs.documents().find(item => item.id === first.id);
  assert.equal(doc.remoteId, null);
  assert.equal(doc.phoneTransfer.status, 'conflict');
});

test('a refused document keeps its own reason, and nothing is invented for the others', () => {
  const { docs, first, second } = withDocuments();
  const applied = applyPhoneAnswer(docs.read().store, {
    answer: {
      accepted: [],
      refused: [{ clientDocId: first.id, reason: 'sync scope denied' }, { clientDocId: second.id, reason: 'document_too_large' }],
    },
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.accepted, 0);
  assert.equal(applied.refused, 2);
  assert.equal(docs.documents().length, 2, 'nothing was deleted on the PC because the phone refused');
  assert.deepEqual(applied.store.documents.map(doc => doc.remoteId), [null, null]);
});

test('an answer that is not an answer is refused without touching the store', () => {
  const { storage, docs } = withDocuments();
  const transfer = createPhoneTransfer({ storage, scope: SCOPE });
  const code = docs.documents().map(doc => doc.contentHash);
  assert.equal(transfer.acceptAnswer('{').reason, 'not_json');
  assert.equal(transfer.acceptAnswer({ accepted: 'yes' }).reason, 'invalid_answer');
  assert.deepEqual(docs.documents().map(doc => doc.contentHash), code, 'the documents are exactly as they were');
});

test('a phone of another account cannot even open the PC store of this one', async () => {
  const { storage } = withDocuments();
  // The store key carries the scope, so a different account reads nothing at all.
  const other = createPhoneTransfer({ storage, scope: OTHER_ACCOUNT });
  assert.equal(other.pendingForPhone().ok, true);
  assert.equal(other.pendingForPhone().documents.length, 0, 'another account sees no documents of this one');
  const built = await other.build();
  assert.equal(built.ok, false);
  assert.equal(built.reason, 'nothing_to_export');
});

// ---------------------------------------------------------------------------
// The security properties the owner asked about: is the file encrypted, and can it be tampered
// with without being noticed. A plain JSON file with the scope inside proves nothing, so these
// check the file itself rather than the code path around it.
// ---------------------------------------------------------------------------

test('the documents are not readable in the file, and the code is not in the file', async () => {
  const { docs } = withDocuments();
  const envelope = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  assert.equal(envelope.bytes.includes('<p>якум</p>'), false, 'the text is not in the clear');
  assert.equal(envelope.bytes.includes('Дарси 1'), false, 'nor are the titles');
  assert.equal(envelope.bytes.includes(envelope.code), false, 'the code that opens it is not written next to it');
  const bare = envelope.code.replace(/-/g, '');
  assert.equal(envelope.bytes.includes(bare), false, 'not even without dashes');
  // The plain header says which account, on purpose (an early refusal), and nothing more.
  const header = JSON.parse(envelope.bytes).header;
  assert.equal(header.scope.userId, SCOPE.userId);
  assert.equal(header.cipher, 'AES-256-GCM');
  assert.ok(header.iterations >= 120000, 'a real key derivation, not a toy one');
});

test('without the right code the file is not opened, and the wrong code is not "close enough"', async () => {
  const { docs } = withDocuments();
  const envelope = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  assert.equal((await readEnvelope(envelope.bytes)).reason, 'invalid_code');
  assert.equal((await readEnvelope(envelope.bytes, { code: 'AAA-AAA-AAA' })).reason, 'cannot_open');
  // One character different, in the last group: still refused. The replacement has to be another
  // letter of the same alphabet, otherwise it would be a malformed code rather than a wrong one.
  const bare = envelope.code.replace(/-/g, '');
  const wrong = `${bare.slice(0, 8)}${bare[8] === '2' ? '3' : '2'}`;
  assert.equal((await readEnvelope(envelope.bytes, { code: wrong })).reason, 'cannot_open');
  // A code with a character that is not in the alphabet is an error, not a silent guess.
  assert.equal((await readEnvelope(envelope.bytes, { code: 'AAA-AAA-AA0' })).reason, 'invalid_code');
  // Lower case and no dashes are accepted: that is how a person retypes it.
  assert.equal((await readEnvelope(envelope.bytes, { code: envelope.code.toLowerCase().replace(/-/g, '') })).ok, true);
});

test('an edited byte, an edited header and a swapped payload are all refused', async () => {
  const { docs } = withDocuments();
  const envelope = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  const file = JSON.parse(envelope.bytes);

  // 1. One base64 character in the payload changed.
  const payload = file.payload;
  const flipped = payload.slice(0, 10) + (payload[10] === 'A' ? 'B' : 'A') + payload.slice(11);
  const editedPayload = JSON.stringify({ ...file, payload: flipped });
  assert.equal((await readEnvelope(editedPayload, { code: envelope.code })).reason, 'cannot_open');

  // 2. The header claims another account: the tag no longer matches, so it does not open.
  const movedHeader = JSON.stringify({ ...file, header: { ...file.header, scope: { ...file.header.scope, userId: OTHER_ACCOUNT.userId } } });
  const moved = await readEnvelope(movedHeader, { code: envelope.code });
  assert.equal(moved.ok, false);
  assert.ok(['cannot_open', 'scope_mismatch'].includes(moved.reason), `refused, got ${moved.reason}`);

  // 3. A payload from one file put into the header of another.
  const other = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  const otherFile = JSON.parse(other.bytes);
  const swapped = JSON.stringify({ header: otherFile.header, iv: file.iv, payload: file.payload });
  assert.equal((await readEnvelope(swapped, { code: other.code })).reason, 'cannot_open');
});

test('a file that asks for a weaker key derivation is refused instead of being made easy to open', async () => {
  const { docs } = withDocuments();
  const envelope = await buildEnvelope({ store: docs.read().store, scope: SCOPE });
  const file = JSON.parse(envelope.bytes);
  for (const iterations of [1, 1000, 119999, 2000001, 'many']) {
    const weak = JSON.stringify({ ...file, header: { ...file.header, iterations } });
    assert.equal((await readEnvelope(weak, { code: envelope.code })).reason, 'weak_kdf', `iterations=${iterations}`);
  }
});

test('the code is a code a person can retype, and it is never the same twice', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i += 1) {
    const code = makeAccessCode();
    assert.match(code, /^[2-9A-KM-NP-Z]{3}-[2-9A-KM-NP-Z]{3}-[2-9A-KM-NP-Z]{3}$/);
    assert.equal(normalizeAccessCode(code.toLowerCase().replace(/-/g, ' ')), code, 'the same code can be typed with spaces or lower case');
    seen.add(code);
  }
  assert.ok(seen.size > 190, 'codes do not repeat');
  assert.equal(normalizeAccessCode('short'), null);
  assert.equal(normalizeAccessCode('AAAA-AAAA-AAAA0'), null, 'a character outside the alphabet is refused, not guessed');
});
