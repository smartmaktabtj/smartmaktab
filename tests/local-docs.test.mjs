import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalDocs, localDocsKey, parseLocalDocs, planSync } from '../shared/local-docs.mjs';

const SCOPE = {
  userId: '33333333-3333-4333-8333-33333333300a',
  organizationId: '11111111-1111-4111-8111-111111111001',
  cabinetId: 'school-teacher',
};
const OTHER_SCHOOL = { ...SCOPE, organizationId: '22222222-2222-4222-8222-222222222002' };

function memoryStorage({ failWrites = false, dropWrites = false } = {}) {
  const data = new Map();
  return {
    data,
    failWrites,
    dropWrites,
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      if (failWrites) throw new Error('quota_exceeded');
      // A store that takes the call but keeps nothing: the write is silently lost.
      if (!dropWrites) data.set(key, String(value));
    },
    removeItem: key => { data.delete(key); },
  };
}

test('a folder and a document survive a restart of the cabinet', () => {
  const storage = memoryStorage();
  const first = createLocalDocs({ storage, scope: SCOPE });
  const folder = first.createFolder('Нақшаҳои дарсӣ');
  assert.equal(folder.ok, true);
  const doc = first.createDocument({ title: 'Дарси 1', folderId: folder.folder.id, html: '<p>як</p>' });
  assert.equal(doc.ok, true);
  assert.equal(first.saveDocument({ documentId: doc.document.id, html: '<p>ду</p>' }).ok, true);

  // Same storage, brand-new instance: this is what a reload or a PC restart looks like.
  const second = createLocalDocs({ storage, scope: SCOPE });
  assert.equal(second.folders().length, 1);
  assert.equal(second.folders()[0].name, 'Нақшаҳои дарсӣ');
  const list = second.contents(folder.folder.id);
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'Дарси 1');
  const doc2 = second.documents().find(item => item.id === doc.document.id);
  assert.equal(doc2.html, '<p>ду</p>');
  assert.equal(doc2.revision, 2);
  // Both revisions are still there, so a save cannot destroy the previous text.
  assert.deepEqual(second.versions(doc.document.id).map(v => v.source), ['local']);
});

test('a write that cannot be verified is reported as a failure and does not fake success', () => {
  const throwing = memoryStorage({ failWrites: true });
  const docs = createLocalDocs({ storage: throwing, scope: SCOPE });
  const created = docs.createDocument({ title: 'Дарси 1', html: '<p>як</p>' });
  assert.equal(created.ok, false);
  assert.ok(['write_failed', 'write_diverged'].includes(created.reason), created.reason);
  assert.equal(docs.documents().length, 0);

  const dropping = memoryStorage({ dropWrites: true });
  const docs2 = createLocalDocs({ storage: dropping, scope: SCOPE });
  const created2 = docs2.createDocument({ title: 'Дарси 1', html: '<p>як</p>' });
  assert.equal(created2.ok, false);
  assert.equal(created2.reason, 'write_diverged');
});

test('a store that cannot be read is never treated as an empty one', () => {
  const broken = parseLocalDocs('{not json', SCOPE);
  assert.equal(broken.store, null);
  assert.equal(broken.reason, 'not_json');

  const foreign = JSON.parse(JSON.stringify({ format: 'smartmaktab.offline-docs.v1', scope: OTHER_SCHOOL }));
  const mismatched = parseLocalDocs(JSON.stringify(foreign), SCOPE);
  assert.equal(mismatched.store, null);
  assert.equal(mismatched.reason, 'scope_mismatch');

  const storage = memoryStorage();
  storage.data.set(localDocsKey(SCOPE), '{not json');
  const docs = createLocalDocs({ storage, scope: SCOPE });
  const read = docs.read();
  assert.equal(read.ok, false);
  assert.equal(read.reason, 'not_json');
  // And a save on top of an unreadable store is refused instead of overwriting it.
  const write = docs.createDocument({ title: 'Нав', html: '<p>x</p>' });
  assert.equal(write.ok, false);
  assert.equal(storage.getItem(localDocsKey(SCOPE)), '{not json');
});

test('another school or another account never sees these documents', () => {
  const storage = memoryStorage();
  const mine = createLocalDocs({ storage, scope: SCOPE });
  mine.createFolder('Моя папка');
  mine.createDocument({ title: 'Мой документ', html: '<p>a</p>' });

  const otherSchool = createLocalDocs({ storage, scope: OTHER_SCHOOL });
  assert.equal(otherSchool.read().source, 'empty');
  assert.equal(otherSchool.folders().length, 0);
  assert.equal(otherSchool.documents().length, 0);

  const otherAccount = createLocalDocs({ storage, scope: { ...SCOPE, userId: '44444444-4444-4444-8444-44444444400b' } });
  assert.equal(otherAccount.documents().length, 0);
});

test('a conflict keeps both versions until a person chooses', () => {
  let now = Date.parse('2026-12-01T09:00:00.000Z');
  const storage = memoryStorage();
  const docs = createLocalDocs({ storage, scope: SCOPE, now: () => now });
  const doc = docs.createDocument({ title: 'Дарси 1', html: '<p>як</p>' }).document;

  // The same document also exists in the cloud, and the two sides were equal at that point.
  const noted = docs.noteRemoteCopy({ documentId: doc.id, remoteId: 'cloud-1', remoteHash: docs.documents()[0].contentHash });
  assert.equal(noted.ok, true);

  // Both sides change: the computer one locally, the cloud one on the server.
  now += 60_000;
  assert.equal(docs.saveDocument({ documentId: doc.id, html: '<p>ду</p>' }).ok, true);
  const localHtml = docs.documents()[0].html;

  const started = docs.startConflict({ documentId: doc.id, remoteHtml: '<p>SEVERAL</p>' });
  assert.equal(started.ok, true);

  // Both sets of bytes are on the computer, and nothing was replaced.
  const withConflict = docs.read().store;
  const conflict = started.store.documents.find(d => d.id === doc.id).conflict;
  assert.equal(conflict.choice, null);
  const remoteVersion = started.store.versions.find(v => v.id === conflict.remoteVersionId);
  const localVersion = started.store.versions.find(v => v.id === conflict.localVersionId);
  assert.equal(remoteVersion.html, '<p>SEVERAL</p>');
  assert.equal(localVersion.html, localHtml);

  // The plan stops here: an unresolved conflict is never uploaded over the cloud copy.
  assert.equal(withConflict.documents.find(d => d.id === doc.id).html, localHtml);
  const plan = planSync({ ...started.store, documents: started.store.documents.map(d => ({ ...d, remoteHash: 'changed-on-server' })) });
  assert.equal(plan.conflict.length, 1);
  assert.equal(plan.upload.length, 0);
});

test('choosing the cloud version keeps the computer version as a version too', () => {
  let now = Date.parse('2026-12-01T10:00:00.000Z');
  const docs = createLocalDocs({ storage: memoryStorage(), scope: SCOPE, now: () => now });
  const doc = docs.createDocument({ title: 'Дарси 2', html: '<p>local-old</p>' }).document;
  now += 1000;
  docs.saveDocument({ documentId: doc.id, html: '<p>local-new</p>' });
  const started = docs.startConflict({ documentId: doc.id, remoteHtml: '<p>cloud</p>' });
  assert.equal(started.ok, true);
  const resolved = docs.resolveConflict({ documentId: doc.id, choice: 'remote' });
  assert.equal(resolved.ok, true);
  assert.equal(docs.documents()[0].html, '<p>cloud</p>');
  const kept = docs.versions(doc.id).map(v => v.html);
  assert.ok(kept.includes('<p>local-new</p>'), 'the local text must still be kept');
  assert.equal(docs.documents()[0].conflict.choice, 'remote');
});

test('deleting a document keeps its last bytes as a version', () => {
  const docs = createLocalDocs({ storage: memoryStorage(), scope: SCOPE });
  const doc = docs.createDocument({ title: 'Дарси 3', html: '<p>keep me</p>' }).document;
  assert.equal(docs.deleteDocument(doc.id).ok, true);
  assert.equal(docs.documents().length, 0);
  assert.ok(docs.versions(doc.id).some(v => v.source === 'delete' && v.html === '<p>keep me</p>'));
});

test('deleting a folder never deletes its documents', () => {
  const docs = createLocalDocs({ storage: memoryStorage(), scope: SCOPE });
  const folder = docs.createFolder('Муваққатӣ').folder;
  const doc = docs.createDocument({ title: 'Дарси 4', folderId: folder.id, html: '<p>x</p>' }).document;
  assert.equal(docs.deleteFolder(folder.id).ok, true);
  assert.equal(docs.folders().length, 0);
  const kept = docs.documents().find(d => d.id === doc.id);
  assert.ok(kept, 'the document must still exist');
  assert.equal(kept.folderId, null);
});
