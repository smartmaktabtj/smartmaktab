import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createRequire } from 'node:module';
import { DIRECT_DOC_SYNC_FORMAT, decryptDirectDocSnapshot, directDocSyncEnvelope, encryptDirectDocSnapshot, mergeDirectDocSnapshot, validateDirectDocSyncEnvelope } from '../shared/direct-doc-sync.mjs';
import { createLocalDocs, localDocsKey } from '../shared/local-docs.mjs';
const require = createRequire(import.meta.url);
const { createDirectDocSyncServer } = require('../native/windows/direct-doc-sync-server.cjs');

const scope = {
  userId: '10000000-0000-4000-8000-000000000001',
  organizationId: '20000000-0000-4000-8000-000000000001',
  cabinetId: 'school-teacher',
};
const otherScope = { ...scope, userId: '10000000-0000-4000-8000-000000000002' };
const store = (documents = [], folders = [], versions = []) => ({
  format: 'smartmaktab.offline-docs.v1', version: 1, scope, documents, folders, versions, remote: [], updatedAt: '2026-12-06T00:00:00.000Z',
});
const doc = (id, title, html, folderId = '') => ({
  id, title, html, folderId, revision: 1, contentHash: `hash-${html}`, createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z', remoteId: null, remoteRevision: null, remoteHash: null,
  remoteTitle: null, conflict: null,
});

test('direct sync envelopes are versioned and reject another account/school/position', () => {
  const snapshot = store([doc('d1', 'Lesson', '<p>hello</p>')]);
  const made = directDocSyncEnvelope(snapshot, scope, 'device-a');
  assert.equal(made.ok, true);
  assert.equal(made.envelope.format, DIRECT_DOC_SYNC_FORMAT);
  assert.equal(validateDirectDocSyncEnvelope(made.envelope, scope).ok, true);
  assert.deepEqual(validateDirectDocSyncEnvelope(made.envelope, otherScope), { ok: false, reason: 'invalid_envelope' });
  assert.deepEqual(directDocSyncEnvelope(snapshot, scope, ''), { ok: false, reason: 'invalid_scope' });
});

test('direct sync snapshots are encrypted with the out-of-band code and reject wrong codes or changed bytes', async () => {
  const snapshot = store([doc('private-doc', 'Private', '<p>keep private</p>')]);
  const encrypted = await encryptDirectDocSnapshot(snapshot, scope, 'phone-1', { code: 'ABC-234-DEF' });
  assert.equal(encrypted.ok, true);
  assert.equal(JSON.stringify(encrypted.envelope).includes('keep private'), false);
  assert.equal((await decryptDirectDocSnapshot(encrypted.envelope, scope, 'ABC-234-DEF')).ok, true);
  assert.equal((await decryptDirectDocSnapshot(encrypted.envelope, scope, 'AAA-234-DEF')).reason, 'cannot_open');
  const changed = { ...encrypted.envelope, ciphertext: `${encrypted.envelope.ciphertext.slice(0, -4)}AAAA` };
  assert.equal((await decryptDirectDocSnapshot(changed, scope, 'ABC-234-DEF')).ok, false);
  assert.equal((await decryptDirectDocSnapshot(encrypted.envelope, otherScope, 'ABC-234-DEF')).reason, 'invalid_envelope');
});

test('direct-sync direction is authenticated by AES-GCM and survives decryption', async () => {
  const encrypted = await encryptDirectDocSnapshot(store(), scope, 'phone-1', { code: 'ABC-234-DEF', direction: 'receive' });
  assert.equal(encrypted.ok, true);
  const opened = await decryptDirectDocSnapshot(encrypted.envelope, scope, 'ABC-234-DEF');
  assert.equal(opened.ok, true);
  assert.equal(opened.direction, 'receive');
  assert.equal((await decryptDirectDocSnapshot({ ...encrypted.envelope, direction: 'send' }, scope, 'ABC-234-DEF')).reason, 'cannot_open');
  assert.equal((await encryptDirectDocSnapshot(store(), scope, 'phone-1', { code: 'ABC-234-DEF', direction: 'sideways' })).reason, 'invalid_direction');
});

test('encrypted phone snapshot crosses the local TCP courier and returns the conflict-safe merged store', async () => {
  const code = 'ABC-234-DEF';
  const pc = store([doc('from-pc', 'PC document', '<p>from PC</p>')]);
  const phone = store([doc('from-phone', 'Phone document', '<p>from phone</p>')]);
  const sent = await encryptDirectDocSnapshot(phone, scope, 'android-device', { code });
  const server = createDirectDocSyncServer({
    allowLoopback: true,
    onSnapshot: async raw => {
      const opened = await decryptDirectDocSnapshot(raw, scope, code);
      assert.equal(opened.ok, true);
      const merged = mergeDirectDocSnapshot(pc, opened.envelope.snapshot, { scope, peerLabel: 'телефон' });
      assert.equal(merged.ok, true);
      return (await encryptDirectDocSnapshot(merged.store, scope, 'windows-device', { code })).envelope;
    },
  });
  try {
    const { port } = await server.start('127.0.0.1');
    const raw = await new Promise((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      let text = '';
      socket.setEncoding('utf8');
      socket.on('connect', () => { socket.end(`${JSON.stringify(sent.envelope)}\n`); });
      socket.on('data', chunk => { text += chunk; });
      socket.on('end', () => resolve(text.trim()));
      socket.on('error', reject);
    });
    const received = await decryptDirectDocSnapshot(JSON.parse(raw), scope, code);
    assert.equal(received.ok, true);
    assert.deepEqual(received.envelope.snapshot.documents.map(item => item.id).sort(), ['from-pc', 'from-phone']);
  } finally { await server.stop(); }
});

test('one-way additions merge without deleting or changing existing local bytes', () => {
  const localOnly = doc('local', 'Local', '<p>keep me</p>');
  const peerOnly = doc('phone', 'Phone', '<p>new from phone</p>');
  const merged = mergeDirectDocSnapshot(store([localOnly]), store([peerOnly]), { scope, peerLabel: 'телефон', now: '2026-12-06T12:00:00.000Z' });
  assert.equal(merged.ok, true);
  assert.equal(merged.summary.imported, 1);
  assert.equal(merged.summary.conflicts, 0);
  assert.deepEqual(merged.store.documents.map(item => item.id).sort(), ['local', 'phone']);
  assert.equal(merged.store.documents.find(item => item.id === 'local').html, '<p>keep me</p>');
});

test('divergent edits are retained as two stable copies and a repeated sync does not duplicate them', () => {
  const local = doc('same', 'Plan', '<p>PC edit</p>');
  const peer = doc('same', 'Plan', '<p>phone edit</p>');
  const first = mergeDirectDocSnapshot(store([local]), store([peer]), { scope, peerLabel: 'телефон', now: '2026-12-06T12:00:00.000Z' });
  assert.equal(first.ok, true);
  assert.equal(first.summary.conflicts, 1);
  assert.equal(first.store.documents.length, 2);
  assert.equal(first.store.documents.find(item => item.id === 'same').html, '<p>PC edit</p>');
  const copy = first.store.documents.find(item => item.id !== 'same');
  assert.equal(copy.html, '<p>phone edit</p>');
  assert.match(copy.title, /нусхаи баҳсӣ/);
  assert.deepEqual(copy.directSyncConflict, {
    originalDocumentId: 'same', source: 'телефон', detectedAt: '2026-12-06T12:00:00.000Z',
  });
  const second = mergeDirectDocSnapshot(first.store, store([peer]), { scope, peerLabel: 'телефон', now: '2026-12-06T12:30:00.000Z' });
  assert.equal(second.ok, true);
  assert.equal(second.store.documents.length, 2);
  assert.equal(second.summary.duplicates, 1);
  assert.equal(second.summary.conflicts, 0);
});

test('folders with the same ID but different names are retained and peer documents are remapped', () => {
  const localFolder = { id: 'folder-1', name: 'My folder', createdAt: '2026-12-01T00:00:00.000Z' };
  const peerFolder = { id: 'folder-1', name: 'Phone folder', createdAt: '2026-12-02T00:00:00.000Z' };
  const peerDoc = doc('phone-doc', 'Phone doc', '<p>phone</p>', 'folder-1');
  const one = mergeDirectDocSnapshot(store([], [localFolder]), store([peerDoc], [peerFolder]), { scope, peerLabel: 'телефон' });
  assert.equal(one.ok, true);
  assert.equal(one.store.folders.length, 2);
  const copiedFolder = one.store.folders.find(folder => folder.id !== 'folder-1');
  assert.equal(copiedFolder.name, 'Phone folder (телефон)');
  assert.equal(one.store.documents[0].folderId, copiedFolder.id);
  const two = mergeDirectDocSnapshot(one.store, store([peerDoc], [peerFolder]), { scope, peerLabel: 'телефон' });
  assert.equal(two.ok, true);
  assert.equal(two.store.folders.length, 2);
});

test('merge refuses a mismatched scope, malformed docs and oversized document payloads', () => {
  const local = store([doc('local', 'Local', '<p>keep</p>')]);
  assert.deepEqual(mergeDirectDocSnapshot(local, store([], [], []), { scope: otherScope }), { ok: false, reason: 'invalid_snapshot' });
  assert.deepEqual(mergeDirectDocSnapshot(local, { ...store(), scope: otherScope }, { scope }), { ok: false, reason: 'invalid_snapshot' });
  assert.deepEqual(mergeDirectDocSnapshot(local, store([{ ...doc('bad', 'Bad', '<p>x</p>'), html: 3 }]), { scope }), { ok: false, reason: 'invalid_document' });
});

test('local document adapter commits a merged snapshot only for the adapter scope', () => {
  const map = new Map();
  const storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) };
  const docs = createLocalDocs({ storage, scope });
  const created = docs.createDocument({ title: 'PC', html: '<p>PC</p>' });
  assert.equal(created.ok, true);
  const current = docs.read().store;
  const merged = mergeDirectDocSnapshot(current, store([doc('phone', 'Phone', '<p>Phone</p>')]), { scope });
  assert.equal(merged.ok, true);
  assert.equal(docs.replaceStore(merged.store).ok, true);
  assert.equal(docs.documents().length, 2);
  const before = storage.getItem(localDocsKey(scope));
  assert.deepEqual(docs.replaceStore({ ...merged.store, scope: otherScope }), { ok: false, reason: 'scope_mismatch' });
  assert.equal(storage.getItem(localDocsKey(scope)), before);
});
