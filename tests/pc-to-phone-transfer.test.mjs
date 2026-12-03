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
import { buildEnvelope, readEnvelope, applyPhoneAnswer, createPhoneTransfer, envelopeDigest, MAX_ENVELOPE_BYTES } from '../shared/pc-to-phone.mjs';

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

test('the file records the account, the school and the position it belongs to', () => {
  const { docs } = withDocuments();
  const envelope = buildEnvelope({ store: docs.read().store, scope: SCOPE });
  assert.equal(envelope.ok, true);
  const read = readEnvelope(envelope.bytes);
  assert.equal(read.ok, true);
  assert.deepEqual(read.scope, SCOPE);
  assert.equal(read.documents.length, 2);
  assert.equal(read.documents[0].html, '<p>якум</p>');
  assert.match(envelope.fileName, /^smartmaktab-school-teacher-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.json$/);
});

test('a phone of another account, another school or another position refuses the file and merges nothing', () => {
  const { docs } = withDocuments();
  const { bytes } = buildEnvelope({ store: docs.read().store, scope: SCOPE });
  for (const [label, scope] of [['account', OTHER_ACCOUNT], ['school', OTHER_SCHOOL], ['position', OTHER_POSITION]]) {
    const read = readEnvelope(bytes, { scope });
    assert.equal(read.ok, false, `another ${label} must refuse the file`);
    assert.equal(read.reason, 'scope_mismatch');
    assert.equal(read.documents, undefined, 'and receives no documents to merge');
  }
  // The same account, school and position accepts it.
  assert.equal(readEnvelope(bytes, { scope: SCOPE }).ok, true);
});

test('a document that is already in the account, or has an open conflict, is not carried', () => {
  const { docs, first } = withDocuments();
  docs.noteRemoteCopy({ documentId: first.id, remoteId: 'srv-1', remoteHash: first.contentHash, remoteRevision: 1 });
  const envelope = buildEnvelope({ store: docs.read().store, scope: SCOPE });
  assert.equal(envelope.documents, 1, 'only the document that exists nowhere else');
  assert.equal(readEnvelope(envelope.bytes).documents[0].title, 'Дарси 2');

  // A document with two versions waiting for a person is not exported either.
  docs.startConflict({ documentId: readEnvelope(envelope.bytes).documents[0].clientDocId, remoteHtml: '<p>аз система</p>' });
  assert.equal(buildEnvelope({ store: docs.read().store, scope: SCOPE }).reason, 'nothing_to_export');
});

test('the file cannot be read as something else, and a truncated or edited file is refused', () => {
  const { docs } = withDocuments();
  const { bytes } = buildEnvelope({ store: docs.read().store, scope: SCOPE });
  assert.equal(readEnvelope('').reason, 'empty');
  assert.equal(readEnvelope('{').reason, 'not_json');
  assert.equal(readEnvelope('{"format":"something.else"}').reason, 'unknown_format');
  assert.equal(readEnvelope(JSON.stringify({ format: 'smartmaktab.pc-to-phone.v1', version: 99 })).reason, 'unknown_version');
  // An edited file changes its digest, which is what the PC shows before the file is moved.
  const edited = bytes.replace('<p>якум</p>', '<p>якуми дигар</p>');
  assert.notEqual(envelopeDigest(edited), envelopeDigest(bytes));
  // And a file over the limit is refused instead of being half-read.
  const huge = JSON.stringify({ format: 'smartmaktab.pc-to-phone.v1', version: 1, scope: SCOPE, documents: [{ clientDocId: 'a', html: 'x'.repeat(MAX_ENVELOPE_BYTES), contentHash: 'aaaaaaaaaaaaaaaa' }] });
  assert.equal(readEnvelope(huge).reason, 'too_large');
});

test('the phone sending the documents and answering is what marks them as sent — a written file alone is not enough', () => {
  const { storage, docs, first, second } = withDocuments();
  const transfer = createPhoneTransfer({ storage, scope: SCOPE });
  const before = docs.documents();
  assert.deepEqual(before.map(doc => doc.remoteId), [null, null]);

  const built = transfer.build({ documentIds: [first.id] });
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

test('a phone that changed the text is not believed, and the document stays unsent', () => {
  const { storage, docs, first } = withDocuments();
  const transfer = createPhoneTransfer({ storage, scope: SCOPE });
  const built = transfer.build({ documentIds: [first.id] });
  assert.equal(built.ok, true);
  const applied = transfer.acceptAnswer({
    accepted: [{ clientDocId: first.id, serverDocumentId: 'srv-1', revision: 1, contentHash: 'ffffffffffffffff' }],
  });
  assert.equal(applied.ok, true);
  const doc = docs.documents().find(item => item.id === first.id);
  assert.equal(doc.remoteId, null, 'a changed text is not marked as the one in the account');
  assert.equal(doc.phoneTransfer.status, 'text_changed_on_phone');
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
  const code = docs.read().store.documents.map(doc => doc.contentHash);
  assert.equal(transfer.acceptAnswer('{').reason, 'not_json');
  assert.equal(transfer.acceptAnswer({ accepted: 'yes' }).reason, 'invalid_answer');
  assert.deepEqual(docs.documents().map(doc => doc.contentHash), code, 'the documents are exactly as they were');
});

test('a phone of another account cannot even open the PC store of this one', () => {
  const { storage } = withDocuments();
  // The store key carries the scope, so a different account reads nothing at all.
  const other = createPhoneTransfer({ storage, scope: OTHER_ACCOUNT });
  assert.equal(other.pendingForPhone().ok, true);
  assert.equal(other.pendingForPhone().documents.length, 0, 'another account sees no documents of this one');
  const built = other.build();
  assert.equal(built.ok, false);
  assert.equal(built.reason, 'nothing_to_export');
});
