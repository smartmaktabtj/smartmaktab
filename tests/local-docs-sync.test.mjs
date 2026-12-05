// Sending local documents to the account: the queue, retries, a dropped connection, rights and
// conflicts with both versions kept.
//
// The server itself is covered by tests/local-document-sync.test.mjs on a real database. Here
// the RPC is an in-memory stand-in that behaves like the real functions: it keeps one row per
// (account, school, position, client id), takes a base revision, answers `conflict` instead of
// overwriting, and answers `duplicate` for a token it has already seen. That lets these tests
// drive the client the way a person would: connect, lose the network, press send twice, restart.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalDocs } from '../shared/local-docs.mjs';
import { createLocalDocsSync, syncTokenFor, syncJournalKey } from '../shared/local-docs-sync.mjs';

const SCOPE = Object.freeze({
  userId: '33333333-3333-4333-8333-33333333300a',
  organizationId: '11111111-1111-4111-8111-111111111001',
  cabinetId: 'school-teacher',
});

function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
  };
}

// The server, in memory, with the same answers as the real functions.
function fakeServer() {
  const rows = new Map();
  const tokens = new Map();
  const calls = [];
  let online = true;
  const key = (args) => `${args.p_org_id}|${args.p_cabinet_id}|${args.p_client_doc_id}`;
  return {
    calls,
    rows,
    setOnline(value) { online = value; },
    failNext(error = 'connection lost') { this.nextError = error; },
    // Somebody else writes straight to the server, as the other device would.
    writeFromAnotherDevice(args) {
      const row = rows.get(key(args));
      if (!row) throw new Error('no such document');
      row.html = args.p_html;
      row.content_hash = args.p_content_hash;
      row.revision += 1;
      return row;
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (!online) throw new Error('Failed to fetch');
      if (this.nextError) { const message = this.nextError; this.nextError = null; throw new Error(message); }
      if (name === 'sync_local_document_push') {
        if (args.p_client_token && tokens.has(args.p_client_token)) {
          const row = rows.get(key(args));
          return { ok: true, duplicate: true, status: 'unchanged', document_id: `srv-${key(args)}`, revision: row.revision, content_hash: row.content_hash };
        }
        let row = rows.get(key(args));
        if (row?.deleted) throw new Error('document_deleted');
        if (!row) {
          row = { title: args.p_title, html: args.p_html, content_hash: args.p_content_hash, revision: 1, conflict_html: null };
          rows.set(key(args), row);
          if (args.p_client_token) tokens.set(args.p_client_token, key(args));
          return { ok: true, duplicate: false, status: 'created', document_id: `srv-${key(args)}`, revision: 1, content_hash: args.p_content_hash };
        }
        if (row.html === args.p_html && row.title === args.p_title) {
          return { ok: true, duplicate: false, status: 'unchanged', document_id: `srv-${key(args)}`, revision: row.revision, content_hash: row.content_hash };
        }
        if (args.p_base_revision !== row.revision) {
          row.conflict_html = args.p_html;
          row.conflict_hash = args.p_content_hash;
          return {
            ok: true, duplicate: false, status: 'conflict', document_id: `srv-${key(args)}`,
            revision: row.revision, content_hash: row.content_hash, stored_hash: row.content_hash,
            sent_hash: args.p_content_hash, stored_html: row.html, kept_both: true,
          };
        }
        row.html = args.p_html;
        row.title = args.p_title;
        row.content_hash = args.p_content_hash;
        row.revision += 1;
        if (args.p_client_token) tokens.set(args.p_client_token, key(args));
        return { ok: true, duplicate: false, status: 'updated', document_id: `srv-${key(args)}`, revision: row.revision, content_hash: args.p_content_hash };
      }
      if (name === 'sync_local_document_resolve_checked' || name === 'sync_local_document_resolve') {
        const row = [...rows.entries()].find(([k]) => `srv-${k}` === args.p_document_id)?.[1];
        if (!row) throw Error('document not found');
        if (row.conflict_html === null) return {ok:true,status:'no_conflict',revision:row.revision};
        if (name === 'sync_local_document_resolve_checked' && (row.revision !== args.p_revision || row.title !== args.p_title || row.html !== args.p_server_html || row.content_hash !== args.p_server_hash || row.conflict_html !== args.p_device_html || row.conflict_hash !== args.p_device_hash)) throw Error('conflict_version_changed');
        if (args.p_choice === 'device') {
          row.html=row.conflict_html; row.content_hash=row.conflict_hash; row.revision += 1;
        }
        row.conflict_html=null; row.conflict_hash=null;
        return {ok:true,status:args.p_choice === 'device' ? 'kept_device' : 'kept_server',revision:row.revision,content_hash:row.content_hash};
      }
      if (name === 'sync_local_document_list') return {ok:true,documents:[...rows.entries()].filter(([k])=>k.startsWith(`${args.p_org_id}|${args.p_cabinet_id}|`)).map(([k,row])=>({document_id:`srv-${k}`,client_doc_id:k.split('|')[2],title:row.title,revision:row.revision,content_hash:row.content_hash,html:row.html,conflict_html:row.conflict_html,has_conflict:row.conflict_html!==null,deleted:Boolean(row.deleted)}))};
      if (name === 'sync_local_document_delete_checked') {
        const row = [...rows.values()].find(item => `srv-${[...rows.keys()].find(k => rows.get(k) === item)}` === args.p_document_id);
        const expectedRev = args.p_revision ?? args.p_expected_revision;
        if (row && expectedRev !== row.revision) {
          return { ok: false, status: 'conflict', revision: row.revision };
        }
        if (row) row.deleted = true;
        return { ok: true, status: 'deleted', revision: row?.revision };
      }
      throw new Error(`unexpected rpc ${name}`);
    },
  };
}

function setup({ storage = memoryStorage(), server = fakeServer(), now = () => Date.now() } = {}) {
  const docs = createLocalDocs({ storage, scope: SCOPE, now });
  const sync = createLocalDocsSync({ docs, storage, scope: SCOPE, rpc: (name, args) => server.rpc(name, args), now });
  return { storage, server, docs, sync };
}

function makeDocument(docs, { title = 'Дарси 1', html = '<p>як</p>' } = {}) {
  const created = docs.createDocument({ title, html });
  assert.equal(created.ok, true, 'the document is created on this computer');
  return created.document;
}

test('a document written offline is sent once, and the server and the computer then agree', async () => {
  const { docs, sync, server } = setup();
  const doc = makeDocument(docs);
  assert.equal(sync.status().pending, 1, 'a document that exists only here is waiting to be sent');

  const result = await sync.sendPending();
  assert.equal(result.ok, true);
  assert.equal(result.sent, 1);
  assert.equal(server.rows.size, 1);
  assert.equal([...server.rows.values()][0].html, '<p>як</p>');
  assert.equal(sync.status().pending, 0, 'nothing is left in the queue');
  assert.equal(sync.status().inSync, 1, 'the computer knows the server has this text');
  const stored = docs.documents().find(item => item.id === doc.id);
  assert.equal(stored.remoteRevision, 1);
  assert.equal(stored.contentHash, stored.remoteHash);
});

test('pressing send twice does not create a second document on the server', async () => {
  const { docs, sync, server } = setup();
  makeDocument(docs);
  await sync.sendPending();
  // The first answer was already applied, so there is nothing left to send: the second press
  // is a no-op rather than a second write.
  const second = await sync.sendPending();
  assert.equal(second.attempted, 0);
  assert.equal(server.rows.size, 1);
  assert.equal(server.calls.filter(call => call.name === 'sync_local_document_push').length, 1);
});

test('a lost answer is retried with the same token, and the server answers duplicate', async () => {
  const { docs, sync, server, storage } = setup();
  makeDocument(docs);
  // The server stores the document but the answer never reaches the computer.
  const realRpc = server.rpc.bind(server);
  server.rpc = async (name, args) => {
    const answer = await realRpc(name, args);
    throw new Error('Failed to fetch');
  };
  const first = await sync.sendPending();
  assert.equal(first.ok, false, 'no answer is a failure, not a success');
  assert.equal(sync.status().pending, 1, 'the document is still waiting');
  assert.match(sync.status().lastError, /fetch/i);
  assert.equal(server.rows.size, 1, 'but the server did receive it');

  // The network comes back. The retry carries the same token and is recognised.
  server.rpc = realRpc;
  const retry = await sync.sendPending();
  assert.equal(retry.ok, true);
  assert.equal(server.rows.size, 1, 'no second document was created');
  assert.equal(sync.status().pending, 0);
  const pushes = server.calls.filter(call => call.name === 'sync_local_document_push');
  assert.equal(pushes[0].args.p_client_token, pushes[1].args.p_client_token, 'the retry reuses the token of the text it is sending');
  assert.equal(pushes[1].args.p_client_token, syncTokenFor({ documentId: docs.documents()[0].id, contentHash: docs.documents()[0].contentHash, baseRevision: 0, title: docs.documents()[0].title }));
  // The journal is written down, so the retry also works after the application is restarted.
  assert.ok(storage.getItem(syncJournalKey(SCOPE)), 'the attempt is recorded next to the documents');
});

test('a dropped connection leaves every document exactly where it was, and nothing is lost', async () => {
  const { docs, sync, server } = setup();
  makeDocument(docs, { title: 'Дарси 1', html: '<p>як</p>' });
  makeDocument(docs, { title: 'Дарси 2', html: '<p>ду</p>' });
  server.setOnline(false);
  const offline = await sync.sendPending();
  assert.equal(offline.ok, false);
  assert.equal(offline.sent, 0);
  assert.equal(offline.failed, 2);
  assert.equal(sync.status().pending, 2);
  assert.equal(docs.status().documents, 2, 'both documents are still on the computer');

  server.setOnline(true);
  const online = await sync.sendPending();
  assert.equal(online.ok, true);
  assert.equal(server.rows.size, 2);
  assert.equal(sync.status().pending, 0);
});

test('one document that cannot be sent does not stop the others', async () => {
  const { docs, sync, server } = setup();
  makeDocument(docs, { title: 'A', html: '<p>a</p>' });
  const broken = makeDocument(docs, { title: 'B', html: '<p>b</p>' });
  makeDocument(docs, { title: 'C', html: '<p>c</p>' });
  // One document is refused by the server (as it would be for a scope that is not held).
  const realRpc = server.rpc.bind(server);
  server.rpc = async (name, args) => {
    if (name === 'sync_local_document_push' && args.p_title === 'B') {
      const error = new Error('sync scope denied');
      error.status = 403;
      throw error;
    }
    return realRpc(name, args);
  };
  const result = await sync.sendPending();
  assert.equal(result.sent, 2, 'the other two went through');
  assert.equal(result.failed, 1);
  assert.equal(server.rows.size, 2);
  assert.equal(sync.status().pending, 1);
  assert.equal(sync.status().items[0].documentId, broken.id, 'the refused one is the one still waiting');
  assert.match(sync.status().lastError, /scope denied/);
});

test('the person\'s rights are not guessed on the computer: a refusal is shown as a refusal', async () => {
  const { docs, sync, server } = setup();
  makeDocument(docs);
  const realRpc = server.rpc.bind(server);
  server.rpc = async (name, args) => {
    if (name === 'sync_local_document_push') {
      const error = new Error('sync scope denied');
      error.status = 403;
      throw error;
    }
    return realRpc(name, args);
  };
  const result = await sync.sendPending();
  assert.equal(result.ok, false);
  assert.equal(sync.status().pending, 1);
  assert.match(sync.status().lastError, /scope denied/);
  // Nothing was marked as sent, so the interface cannot claim the document is in the account.
  assert.equal(docs.documents()[0].remoteId, null);
});

test('two devices writing different text keep both versions, on the server and on the computer', async () => {
  const { docs, sync, server } = setup();
  const doc = makeDocument(docs, { html: '<p>версия 1</p>' });
  await sync.sendPending();
  // The other device writes version 2 straight to the server.
  server.writeFromAnotherDevice({ p_org_id: SCOPE.organizationId, p_cabinet_id: SCOPE.cabinetId, p_client_doc_id: doc.id, p_html: '<p>версия 2 (телефон)</p>', p_content_hash: 'ffffffffffffffff' });

  // This computer edits from its old revision, so the server must not take the text blindly.
  docs.saveDocument({ documentId: doc.id, html: '<p>версия 3 (компьютер)</p>' });
  const result = await sync.sendPending();
  assert.equal(result.conflicts, 1, 'the send is reported as a conflict');
  assert.equal(server.rows.size, 1, 'no second document was created');
  const row = [...server.rows.values()][0];
  assert.equal(row.html, '<p>версия 2 (телефон)</p>', 'the server kept its text');
  assert.equal(row.conflict_html, '<p>версия 3 (компьютер)</p>', 'and kept ours beside it');

  // Locally the same: our text stays current, the server text is stored as a version, and the
  // conflict waits for a person.
  const state = docs.documents().find(item => item.id === doc.id);
  assert.equal(state.html, '<p>версия 3 (компьютер)</p>');
  assert.ok(state.conflict, 'the conflict is recorded, not silently resolved');
  const versions = docs.versions(doc.id).map(item => item.html);
  assert.ok(versions.includes('<p>версия 2 (телефон)</p>'), 'the server text is recoverable on the computer');
  assert.equal(sync.status().conflicts, 1);
});

test('after a conflict, choosing the computer version sends it and nothing is lost', async () => {
  const { docs, sync, server } = setup();
  const doc = makeDocument(docs, { html: '<p>1</p>' });
  await sync.sendPending();
  server.writeFromAnotherDevice({ p_org_id: SCOPE.organizationId, p_cabinet_id: SCOPE.cabinetId, p_client_doc_id: doc.id, p_html: '<p>2 (server)</p>', p_content_hash: 'ffffffffffffffff' });
  docs.saveDocument({ documentId: doc.id, html: '<p>3 (pc)</p>' });
  await sync.sendPending();

  const chosen = await sync.resolveConflict({ documentId: doc.id, choice: 'local' });
  assert.equal(chosen.ok, true);
  assert.equal(chosen.status, 'kept_device');
  const row = [...server.rows.values()][0];
  assert.equal(row.html, '<p>3 (pc)</p>', 'the version the person kept is now the current one');
  assert.equal(row.revision, 3, 'the server version moved on, so the change is a real new revision');
  assert.equal((await sync.status()).conflicts, 0);
  // Both texts are still in the local history.
  const versions = docs.versions(doc.id).map(item => item.html);
  assert.ok(versions.includes('<p>2 (server)</p>'));
});

test('after a conflict, choosing the system version keeps the computer text in the history', async () => {
  const { docs, sync, server } = setup();
  const doc = makeDocument(docs, { html: '<p>1</p>' });
  await sync.sendPending();
  server.writeFromAnotherDevice({ p_org_id: SCOPE.organizationId, p_cabinet_id: SCOPE.cabinetId, p_client_doc_id: doc.id, p_html: '<p>2 (server)</p>', p_content_hash: 'eeeeeeeeeeeeeeee' });
  docs.saveDocument({ documentId: doc.id, html: '<p>3 (pc)</p>' });
  await sync.sendPending();

  const chosen = await sync.resolveConflict({ documentId: doc.id, choice: 'remote' });
  assert.equal(chosen.ok, true);
  assert.equal(chosen.status, 'kept_server');
  assert.equal(docs.documents().find(item => item.id === doc.id).html, '<p>2 (server)</p>');
  const versions = docs.versions(doc.id).map(item => item.html);
  assert.ok(versions.includes('<p>3 (pc)</p>'), 'the computer text is still there');
  assert.equal(server.calls.filter(call => call.name === 'sync_local_document_resolve_checked').length, 1);
});

test('a refused conflict choice changes nothing, locally or on the server', async () => {
  const { docs, sync, server } = setup();
  const doc = makeDocument(docs, { html: '<p>1</p>' });
  await sync.sendPending();
  server.writeFromAnotherDevice({ p_org_id: SCOPE.organizationId, p_cabinet_id: SCOPE.cabinetId, p_client_doc_id: doc.id, p_html: '<p>2</p>', p_content_hash: 'dddddddddddddddd' });
  docs.saveDocument({ documentId: doc.id, html: '<p>3</p>' });
  await sync.sendPending();
  server.setOnline(false);
  const chosen = await sync.resolveConflict({ documentId: doc.id, choice: 'local' });
  assert.equal(chosen.ok, false);
  assert.equal(chosen.status, 'network_error');
  // Still a conflict on this computer: a half-applied choice would hide the other text.
  const state = docs.documents().find(item => item.id === doc.id);
  assert.ok(state.conflict && !state.conflict.resolvedAt);
  assert.equal(state.html, '<p>3</p>');
});

test('deleting a document the server has moved past is refused, and the document stays', async () => {
  const { docs, sync, server } = setup();
  const doc = makeDocument(docs);
  await sync.sendPending();
  server.writeFromAnotherDevice({ p_org_id: SCOPE.organizationId, p_cabinet_id: SCOPE.cabinetId, p_client_doc_id: doc.id, p_html: '<p>newer</p>', p_content_hash: 'cccccccccccccccc' });
  const deleted = await sync.deleteEverywhere(doc.id);
  assert.equal(deleted.ok, false);
  assert.equal(deleted.status, 'conflict');
  assert.equal(docs.documents().length, 1, 'nothing was deleted on this computer either');
  assert.equal(server.rows.size, 1);
});

test('a document that only exists here is deleted without asking the server', async () => {
  const { docs, sync, server } = setup();
  const doc = makeDocument(docs);
  const deleted = await sync.deleteEverywhere(doc.id);
  assert.equal(deleted.ok, true);
  assert.equal(docs.documents().length, 0);
  assert.equal(server.calls.length, 0, 'the server was never asked about a document it does not have');
});

test('after a restart the same work is resumed, not repeated', async () => {
  const storage = memoryStorage();
  const server = fakeServer();
  const first = setup({ storage, server });
  const doc = makeDocument(first.docs);
  await first.sync.sendPending();
  first.docs.saveDocument({ documentId: doc.id, html: '<p>як (нав)</p>' });
  assert.equal(first.sync.status().pending, 1);

  // The application is closed and started again over the same storage: a new store and a new
  // client, exactly as the cabinet builds them.
  const second = setup({ storage, server });
  assert.equal(second.sync.status().pending, 1, 'the pending work came back');
  assert.equal(second.docs.documents().length, 1, 'and it is the same document, not a copy');
  const sent = await second.sync.sendPending();
  assert.equal(sent.ok, true);
  assert.equal(server.rows.size, 1);
  assert.equal([...server.rows.values()][0].html, '<p>як (нав)</p>');
  assert.equal(second.sync.status().pending, 0);
});

test('the send token is stable for the same text and changes when the text changes', () => {
  const base = { documentId: 'doc-1', contentHash: 'aaaaaaaaaaaaaaaa', baseRevision: 0 };
  assert.equal(syncTokenFor(base), syncTokenFor({ ...base }));
  assert.notEqual(syncTokenFor(base), syncTokenFor({ ...base, contentHash: 'bbbbbbbbbbbbbbbb' }));
  assert.notEqual(syncTokenFor(base), syncTokenFor({ ...base, baseRevision: 2 }));
  assert.match(syncTokenFor(base), /^[a-z0-9]{16,40}$/);
});

test('a whole offline session is sent after reconnecting without duplicates or lost text', async () => {
  const storage = memoryStorage();
  const server = fakeServer();
  const { docs, sync } = setup({ storage, server });
  // Three documents written with no internet, one of them edited twice.
  const a = makeDocument(docs, { title: 'A', html: '<p>a1</p>' });
  makeDocument(docs, { title: 'B', html: '<p>b1</p>' });
  const c = makeDocument(docs, { title: 'C', html: '<p>c1</p>' });
  docs.saveDocument({ documentId: c.id, html: '<p>c2</p>' });
  docs.saveDocument({ documentId: a.id, html: '<p>a2</p>' });
  // Pressing send with no network achieves nothing, and loses nothing.
  server.setOnline(false);
  await sync.sendPending();
  server.setOnline(true);

  const first = await sync.sendPending();
  assert.equal(first.sent, 3);
  assert.equal(server.rows.size, 3, 'three documents, not five');
  const byTitle = new Map([...server.rows.values()].map(row => [row.html, row]));
  assert.ok(byTitle.has('<p>a2</p>'), 'the last text of each document is what went');
  assert.ok(byTitle.has('<p>b1</p>'));
  assert.ok(byTitle.has('<p>c2</p>'));

  // Sending again right after changes nothing: there is nothing waiting.
  const again = await sync.sendPending();
  assert.equal(again.attempted, 0);
  assert.equal(server.rows.size, 3);
  assert.equal(sync.status().pending, 0);
});

test('the journal never lets an unsent document look sent after a restart', async () => {
  const storage = memoryStorage();
  const server = fakeServer();
  const first = setup({ storage, server });
  const doc = makeDocument(first.docs);
  server.setOnline(false);
  await first.sync.sendPending();
  assert.equal(first.sync.status().failed, 1);

  // Restart: the refusal is still visible, and the document is still waiting.
  const second = setup({ storage, server });
  const state = second.sync.status();
  assert.equal(state.pending, 1);
  assert.equal(state.failed, 1);
  assert.match(state.lastError, /fetch/i);
  assert.equal(second.docs.documents().find(item => item.id === doc.id).remoteId, null, 'it was never marked as sent');

  server.setOnline(true);
  const sent = await second.sync.sendPending();
  assert.equal(sent.ok, true);
  assert.equal(second.sync.status().pending, 0);
  assert.equal(second.sync.status().failed, 0, 'the old failure is cleared once the text really is in the account');
});

test('unverified server acknowledgements never mark a document sent', async () => {
  for (const answer of [
    null, { ok: true }, { ok: true, status: 'created', document_id: 'srv-1', revision: 1 },
    { ok: true, status: 'updated', document_id: 'srv-1', revision: 1, content_hash: 'bad' },
    { ok: true, status: 'unexpected', document_id: 'srv-1', revision: 1, content_hash: 'bad' },
  ]) {
    const storage=memoryStorage(),docs=createLocalDocs({storage,scope:SCOPE});
    const doc=makeDocument(docs);
    const sync=createLocalDocsSync({docs,storage,scope:SCOPE,rpc:async()=>answer});
    assert.equal((await sync.pushOne(doc.id)).ok,false);
    assert.equal(sync.status().pending,1);
    assert.equal(docs.documents()[0].remoteId,null);
    assert.equal(docs.documents()[0].html,doc.html);
  }
});

test('refused deletion or conflict resolution keeps local document and versions', async () => {
  const {docs,sync,server,storage}=setup();
  const doc=makeDocument(docs);
  await sync.pushOne(doc.id);
  const refusal=createLocalDocsSync({docs,storage,scope:SCOPE,rpc:async()=>({ok:false,status:'denied'})});
  assert.equal((await refusal.deleteEverywhere(doc.id)).ok,false);
  assert.equal(docs.documents().length,1);
  assert.equal(docs.startConflict({documentId:doc.id,remoteHtml:'<p>другая версия</p>'}).ok,true);
  const before=JSON.stringify(docs.read().store);
  assert.equal((await refusal.resolveConflict({documentId:doc.id,choice:'remote'})).ok,false);
  assert.equal(JSON.stringify(docs.read().store),before);
});

test('a real conflict response without HTML retrieves the remote version before choosing', async () => {
  const storage=memoryStorage(),docs=createLocalDocs({storage,scope:SCOPE});
  const doc=makeDocument(docs);
  let available=false;
  const rpc=async (name,args)=>{
    if(name==='sync_local_document_push') return {ok:true,status:'conflict',document_id:'remote-1',revision:2,stored_hash:'remote-hash'};
    if(name==='sync_local_document_list') return available ? {ok:true,documents:[{document_id:'remote-1',client_doc_id:doc.id,content_hash:'remote-hash',html:'<p>server</p>'}]} : {ok:false};
    throw Error('unexpected');
  };
  const sync=createLocalDocsSync({docs,storage,scope:SCOPE,rpc});
  assert.equal((await sync.pushOne(doc.id)).status,'remote_version_unavailable');
  assert.equal(docs.documents()[0].conflict,null);
  assert.equal(sync.status().pending,1);
  available=true;
  assert.equal((await sync.pushOne(doc.id)).status,'conflict');
  const state=docs.read().store;
  assert.ok(state.documents[0].conflict);
  assert.ok(state.versions.some(v=>v.html==='<p>server</p>'));
  assert.equal(state.documents[0].html,doc.html);
});


test('renames are queued and an edit during an in-flight send stays pending', async () => {
  const { docs, sync, server } = setup();
  const doc = makeDocument(docs);
  await sync.sendPending();
  docs.saveDocument({ documentId: doc.id, html: doc.html, title: 'Номи дуюм' });
  assert.equal(sync.status().pending, 1);
  const original = server.rpc.bind(server);
  server.rpc = async (name, args) => {
    const answer = await original(name, args);
    if (name === 'sync_local_document_push') docs.saveDocument({ documentId: doc.id, html: doc.html, title: 'Номи сеюм' });
    return answer;
  };
  await sync.sendPending();
  assert.equal(docs.documents()[0].remoteTitle, 'Номи дуюм');
  assert.equal(sync.status().pending, 1);
  server.rpc = original;
  await sync.sendPending();
  assert.equal(sync.status().pending, 0);
  assert.equal([...server.rows.values()][0].title, 'Номи сеюм');
});

test('older documents with unknown acknowledged titles are conservatively queued', async () => {
  const { docs, sync } = setup();
  const doc = makeDocument(docs);
  await sync.sendPending();
  docs.noteRemoteCopy({ documentId: doc.id, remoteId: 'old', remoteHash: doc.contentHash, remoteRevision: 1 });
  assert.equal(sync.status().pending, 1);
});

test('lost conflict response is recovered only when the server still holds the exact sent copy', async () => {
  for (const mode of ['matching','different-text','different-title','deleted','different-id','no-conflict']) {
    const storage=memoryStorage(), docs=createLocalDocs({storage,scope:SCOPE});
    const doc=makeDocument(docs);
    docs.noteRemoteCopy({documentId:doc.id,remoteId:'remote-1',remoteHash:'old',remoteRevision:1,remoteTitle:doc.title});
    const row={document_id:'remote-1',client_doc_id:doc.id,title:doc.title,revision:2,content_hash:'server-hash',html:'<p>server</p>',conflict_html:doc.html,deleted:false,has_conflict:true};
    if(mode==='different-text') row.conflict_html='<p>another device</p>';
    if(mode==='different-title') row.title='different';
    if(mode==='deleted') row.deleted=true;
    if(mode==='different-id') row.document_id='remote-2';
    if(mode==='no-conflict') row.has_conflict=false;
    const rpc=async name=>{if(name==='sync_local_document_push') throw Error('document_conflict_pending'); if(name==='sync_local_document_list') return {ok:true,documents:[row]}; throw Error('unexpected');};
    const sync=createLocalDocsSync({docs,storage,scope:SCOPE,rpc});
    const result=await sync.pushOne(doc.id);
    if(mode==='matching') {
      assert.equal(result.status,'conflict');
      assert.equal(result.answer.recovered,true);
      assert.equal(docs.documents()[0].remoteRevision,2);
      assert.ok(docs.read().store.versions.some(version=>version.html===row.html));
    } else {
      assert.equal(result.status,'conflict_not_verified');
      assert.equal(docs.documents()[0].conflict,null);
      assert.equal(docs.documents()[0].html,doc.html);
      assert.equal(sync.status().pending,1);
    }
  }
});

test('an edit while a conflict response is in flight is not mistaken for the sent copy', async () => {
  const storage=memoryStorage(),docs=createLocalDocs({storage,scope:SCOPE});
  const doc=makeDocument(docs);
  const rpc=async()=>{
    docs.saveDocument({documentId:doc.id,html:'<p>new edit</p>',title:doc.title});
    return {ok:true,status:'conflict',document_id:'remote-1',revision:2,stored_hash:'server-hash',stored_html:'<p>server</p>'};
  };
  const sync=createLocalDocsSync({docs,storage,scope:SCOPE,rpc});
  assert.equal((await sync.pushOne(doc.id)).status,'local_version_changed');
  assert.equal(docs.documents()[0].html,'<p>new edit</p>');
  assert.equal(docs.documents()[0].conflict,null);
  assert.equal(sync.status().pending,1);
});

test('lost resolution response is recovered only after verifying the selected version', async () => {
  for (const choice of ['local','remote']) {
    const {docs,sync,server}=setup();
    const doc=makeDocument(docs,{html:'<p>base</p>'});
    await sync.sendPending();
    server.writeFromAnotherDevice({p_org_id:SCOPE.organizationId,p_cabinet_id:SCOPE.cabinetId,p_client_doc_id:doc.id,p_html:'<p>server</p>',p_content_hash:makeDocument(createLocalDocs({storage:memoryStorage(),scope:SCOPE}),{html:'<p>server</p>'}).contentHash});
    docs.saveDocument({documentId:doc.id,html:'<p>device</p>'});
    await sync.sendPending();
    const original=server.rpc.bind(server);
    let lost=true;
    server.rpc=async(name,args)=>{ const result=await original(name,args); if(name==='sync_local_document_resolve_checked' && lost){lost=false;throw Error('lost response');} return result; };
    assert.equal((await sync.resolveConflict({documentId:doc.id,choice})).status,'network_error');
    assert.equal(sync.status().conflicts,1);
    const recovered=await sync.resolveConflict({documentId:doc.id,choice});
    assert.equal(recovered.ok,true);
    assert.equal(sync.status().conflicts,0);
    assert.equal(sync.status().pending,0);
    assert.equal(docs.documents()[0].html,choice==='local'?'<p>device</p>':'<p>server</p>');
    assert.equal(docs.documents()[0].remoteRevision,choice==='local'?3:2);
  }
});

test('a different resolution or newer edit is never accepted as a lost response', async () => {
  for (const mode of ['different-choice','new-revision','edit-during-call']) {
    const {docs,sync,server}=setup();
    const doc=makeDocument(docs,{html:'<p>base</p>'});
    await sync.sendPending();
    server.writeFromAnotherDevice({p_org_id:SCOPE.organizationId,p_cabinet_id:SCOPE.cabinetId,p_client_doc_id:doc.id,p_html:'<p>server</p>',p_content_hash:makeDocument(createLocalDocs({storage:memoryStorage(),scope:SCOPE}),{html:'<p>server</p>'}).contentHash});
    docs.saveDocument({documentId:doc.id,html:'<p>device</p>'});
    await sync.sendPending();
    const original=server.rpc.bind(server);
    if(mode==='different-choice') await original('sync_local_document_resolve',{p_document_id:docs.documents()[0].remoteId,p_choice:'server'});
    if(mode==='new-revision') {
      await original('sync_local_document_resolve',{p_document_id:docs.documents()[0].remoteId,p_choice:'device'});
      [...server.rows.values()][0].revision += 1;
    }
    if(mode==='edit-during-call') server.rpc=async(name,args)=>{
      const result=await original(name,args);
      if(name==='sync_local_document_resolve_checked') docs.saveDocument({documentId:doc.id,html:'<p>new local edit</p>'});
      return result;
    };
    const result=await sync.resolveConflict({documentId:doc.id,choice:'local'});
    assert.equal(result.ok,false);
    assert.equal(sync.status().conflicts,1);
    if(mode==='edit-during-call') assert.equal(docs.documents()[0].html,'<p>new local edit</p>');
  }
});

test('an edit during a confirmed remote delete remains on the computer', async () => {
  const {docs,sync,server}=setup();
  const doc=makeDocument(docs);
  await sync.sendPending();
  const original=server.rpc.bind(server);
  server.rpc=async(name,args)=>{
    const result=await original(name,args);
    if(name==='sync_local_document_delete_checked') docs.saveDocument({documentId:doc.id,html:'<p>new edit</p>',title:'New title'});
    return result;
  };
  const result=await sync.deleteEverywhere(doc.id);
  assert.equal(result.ok,false);
  assert.equal(result.reason,'server_deleted_local_changed');
  assert.equal(docs.documents()[0].html,'<p>new edit</p>');
  assert.equal(docs.documents()[0].title,'New title');
});

test('deletion cannot discard an unresolved local conflict or an unverified revision', async () => {
  const {docs,sync}=setup();
  const doc=makeDocument(docs);
  await sync.sendPending();
  docs.startConflict({documentId:doc.id,remoteHtml:'<p>other</p>'});
  assert.equal((await sync.deleteEverywhere(doc.id)).reason,'conflict_pending');
  assert.equal(docs.documents().length,1);
});

test('server-deleted document preserves local copy as serverDeleted until user recovers as new copy or discards', async () => {
  const {docs,sync,server}=setup();
  const doc=makeDocument(docs,{title:'Барномаи солона',html:'<p>муҳим</p>'});
  await sync.sendPending();
  const remoteId=docs.documents()[0].remoteId;

  // Another device deletes the document on the server while this computer edits locally.
  await server.rpc('sync_local_document_delete_checked',{p_document_id:remoteId,p_expected_revision:1});
  docs.saveDocument({documentId:doc.id,html:'<p>муҳим + таҳрири нав</p>',title:'Барномаи солона'});
  await sync.sendPending();
  assert.equal(docs.documents().length,1,'local copy is NOT silently deleted');
  assert.ok(docs.documents()[0].serverDeleted,'marked serverDeleted');
  assert.equal(sync.status().deletedOnServer,1);

  // User chooses to recover it as a new copy -> fresh UUID re-identified & pushed cleanly.
  const recovered=await sync.recoverDeletedDocument(doc.id);
  assert.equal(recovered.ok,true);
  assert.notEqual(recovered.documentId,doc.id);
  assert.equal(docs.documents().length,1);
  assert.equal(sync.status().deletedOnServer,0);

  // Explicit user discard path removes a serverDeleted copy cleanly when requested.
  const curId=docs.documents()[0].id;
  await server.rpc('sync_local_document_delete_checked',{p_document_id:docs.documents()[0].remoteId,p_expected_revision:1});
  docs.saveDocument({documentId:curId,html:'<p>боз таҳрир</p>',title:'Барномаи солона'});
  await sync.sendPending();
  assert.equal(sync.status().deletedOnServer,1);
  const discarded=sync.discardDeletedDocument(curId);
  assert.equal(discarded.ok,true);
  assert.equal(docs.documents().length,0);
});

