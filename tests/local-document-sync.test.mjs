// Server-side sync of documents created on a PC with no internet.
//
// These tests run the real migrations, then the new sync functions, in an in-memory database.
// They check the promises the client relies on:
//   * the scope (account, school, position) is enforced on every call, in both directions;
//   * two devices writing different text is a conflict, and BOTH versions stay on the server;
//   * a retry with the same token does not create a second document;
//   * a repeated send of the same text does not inflate the history;
//   * a stale delete cannot destroy newer work, and a delete is soft.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase/migrations');

function preamble() {
  const source = readFileSync(path.join(ROOT, 'tests/stage5-payments-import.test.mjs'), 'utf8');
  const marker = 'const PREAMBLE_SQL =';
  const start = source.indexOf(marker) + marker.length;
  // eslint-disable-next-line no-eval
  return eval(source.slice(start, source.indexOf('`;', start) + 2).trim());
}

async function boot({ crlf = false } = {}) {
  const db = new PGlite();
  await db.exec(preamble());
  for (const file of readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
      .replace(/^create extension if not exists pgcrypto.*$/gim, '-- pgcrypto skipped in pglite');
    await db.exec(crlf && /^(20261201120000|20261209000100|20261210000100|20261210000200|20261210000300|20261210000400|20261211000100)/.test(file) ? sql.replace(/\n/g, '\r\n') : sql);
  }
  return db;
}

const uid = n => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rows = (db, sql, args = []) => db.query(sql, args).then(r => r.rows);

async function asUser(db, n, fn) {
  await db.query('select set_config($1,$2,false)', ['request.jwt.claims', JSON.stringify({ sub: uid(n), role: 'authenticated' })]);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

const hash = text => {
  // A cheap stable identity for the tests; the client uses its own content hash.
  let a = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return a.toString(16).padStart(8, '0').repeat(2);
};

async function fixture(db) {
  await db.exec(`insert into auth.users(id,email) values ('${uid(1)}','dev@example.test'),('${uid(5)}','teacher@example.test'),('${uid(6)}','outsider@example.test'),('${uid(7)}','director@example.test')`);
  await db.exec(`insert into smartmaktab_private.platform_developers(user_id) values ('${uid(1)}')`);
  const orgA = (await asUser(db, 1, () => rows(db, "select public.admin_upsert_organization('Школа А','school',null,null,'Суғд','Хуҷанд','901') id")))[0].id;
  const orgB = (await asUser(db, 1, () => rows(db, "select public.admin_upsert_organization('Школа Б','school',null,null,'Суғд','Истаравшан','902') id")))[0].id;
  // The teacher works in school A as a teacher and in school B as a class teacher.
  // One membership, two positions: the teacher holds `school-teacher` in school A and
  // `school-class-teacher` in school B.
  await asUser(db, 1, () => rows(db, "select public.admin_assign_membership($1,$2,'teacher','school-teacher')", [uid(5), orgA]));
  await asUser(db, 1, () => rows(db, "select public.admin_assign_membership($1,$2,'teacher','school-class-teacher')", [uid(5), orgB]));
  // All ordinary tests use a valid personal subscription, not a school license.
  await db.query(`update public.school_memberships set subscription_status='active', subscription_expires_at=now()+interval '30 days', subscription_test_locked=false where user_id in ($1,$2)`, [uid(5),uid(7)]);
  // Somebody who is a member of nothing.
  return { orgA, orgB };
}

const push = (db, n, args) => asUser(db, n, () => rows(db, 'select public.sync_local_document_push($1,$2,$3,$4,$5,$6,$7,$8) r', args)).then(r => r[0].r);
const list = (db, n, org, cabinet, includeHtml = false) =>
  asUser(db, n, () => rows(db, 'select public.sync_local_document_list($1,$2,$3) r', [org, cabinet, includeHtml])).then(r => r[0].r);
const resolve = (db, n, docId, choice) =>
  asUser(db, n, () => rows(db, 'select public.sync_local_document_resolve($1,$2,$3) r', [docId, choice, null])).then(r => r[0].r);
const remove = (db, n, docId, base) =>
  asUser(db, n, () => rows(db, 'select public.sync_local_document_delete($1,$2) r', [docId, base])).then(r => r[0].r);
const revisions = (db, docId) =>
  rows(db, 'select revision, html, content_hash, source from public.user_local_document_revisions where document_id=$1 order by id', [docId]);

test('a document created on a PC is stored under the account, the school and the position', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const html = '<p>Матни дарс</p>';
  const created = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Дарси 1', html, hash(html), 0, 'token-0001']);
  assert.equal(created.ok, true);
  assert.equal(created.status, 'created');
  assert.equal(created.revision, 1);

  const mine = await list(db, 5, orgA, 'school-teacher', true);
  assert.equal(mine.documents.length, 1);
  assert.equal(mine.documents[0].client_doc_id, 'doc-1');
  assert.equal(mine.documents[0].html, html);
  assert.equal(mine.documents[0].revision, 1);
  assert.equal(mine.documents[0].has_conflict, false);
  await db.close();
});

test('the same document id in another school or another position is a separate document', async () => {
  const db = await boot();
  const { orgA, orgB } = await fixture(db);
  const a = '<p>A</p>';
  const b = '<p>B</p>';
  await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Дарси А', a, hash(a), 0, null]);
  // The same id in the teacher's other school and other position.
  const other = await push(db, 5, ['doc-1', orgB, 'school-class-teacher', 'Дарси Б', b, hash(b), 0, null]);
  assert.equal(other.status, 'created', 'a different scope is a different document');

  const inA = await list(db, 5, orgA, 'school-teacher', true);
  const inB = await list(db, 5, orgB, 'school-class-teacher', true);
  assert.equal(inA.documents.length, 1);
  assert.equal(inB.documents.length, 1);
  assert.equal(inA.documents[0].html, a);
  assert.equal(inB.documents[0].html, b);
  await db.close();
});

test('the position must be really held, and a stranger cannot read or write the scope', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const html = '<p>x</p>';
  // The teacher claims a position they do not hold in this school.
  await assert.rejects(
    push(db, 5, ['doc-1', orgA, 'school-director', 'x', html, hash(html), 0, null]),
    { code: '42501' },
    'a position that is not held is refused',
  );
  // Somebody who is not a member at all.
  await assert.rejects(push(db, 6, ['doc-1', orgA, 'school-teacher', 'x', html, hash(html), 0, null]), { code: '42501' });
  await assert.rejects(list(db, 6, orgA, 'school-teacher'), { code: '42501' });
  await assert.rejects(list(db, 5, orgA, 'school-director'), { code: '42501' }, 'reading a position that is not held is refused');
  // And a caller with no session at all is refused.
  await db.query('select set_config($1,$2,false)', ['request.jwt.claims', '']);
  await assert.rejects(rows(db, "select public.sync_local_document_list($1,'school-teacher',false)", [orgA]), { code: '42501' });
  await db.close();
});

test('one account never sees the documents of another account in the same scope', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  await asUser(db, 1, () => rows(db, "select public.admin_assign_membership($1,$2,'teacher','school-teacher')", [uid(7), orgA]));
  await db.query(`update public.school_memberships set subscription_status='active', subscription_expires_at=now()+interval '30 days', subscription_test_locked=false where user_id=$1`, [uid(7)]);
  const html = '<p>личное</p>';
  const mine = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Мой', html, hash(html), 0, null]);
  const theirs = await list(db, 7, orgA, 'school-teacher', true);
  assert.equal(theirs.documents.length, 0, 'another account in the same school sees nothing');
  // And cannot resolve or delete by guessing the id.
  await assert.rejects(resolve(db, 7, mine.document_id, 'server'), { code: '42501' });
  await assert.rejects(remove(db, 7, mine.document_id, null), { code: '42501' });
  await db.close();
});

test('two devices writing different text is a conflict and both versions stay on the server', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const v1 = '<p>версия 1</p>';
  const created = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Дарси 1', v1, hash(v1), 0, null]);

  // Device A saw revision 1 and saves again: that is a normal update.
  const v2 = '<p>версия 2 (телефон)</p>';
  const updated = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Дарси 1', v2, hash(v2), created.revision, null]);
  assert.equal(updated.status, 'updated');
  assert.equal(updated.revision, 2);

  // Device B still thinks it is at revision 1 and saves its own text.
  const vPc = '<p>версия 3 (компьютер)</p>';
  const conflict = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Дарси 1', vPc, hash(vPc), 1, null]);
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.kept_both, true);
  assert.equal(conflict.revision, 2, 'the stored text was not replaced');

  // Nothing was lost: the stored text is still the current one, the sent text is kept beside it.
  const withHtml = await list(db, 5, orgA, 'school-teacher', true);
  assert.equal(withHtml.documents[0].html, v2);
  assert.equal(withHtml.documents[0].has_conflict, true);
  assert.equal(withHtml.documents[0].conflict_html, vPc);

  const history = await revisions(db, created.document_id);
  assert.deepEqual(history.map(r => r.html), [v1, v2, vPc]);
  assert.deepEqual(history.map(r => r.source), ['save', 'save', 'conflict_lost']);
  await db.close();
});

test('a person can choose the computer version, and the other one is still in the history', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const v1 = '<p>1</p>';
  const doc = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', v1, hash(v1), 0, null]);
  const v2 = '<p>2 (server)</p>';
  await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', v2, hash(v2), 1, null]);
  const vPc = '<p>3 (pc)</p>';
  await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', vPc, hash(vPc), 1, null]);

  const chosen = await resolve(db, 5, doc.document_id, 'device');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.status, 'kept_device');
  const after = await list(db, 5, orgA, 'school-teacher', true);
  assert.equal(after.documents[0].html, vPc, 'the chosen version is now current');
  assert.equal(after.documents[0].has_conflict, false);
  const history = await revisions(db, doc.document_id);
  assert.ok(history.some(r => r.html === v2), 'the server text is still recoverable');
  await db.close();
});

test('a repeated send is idempotent: no second document, no inflated history', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const html = '<p>один</p>';
  const first = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', html, hash(html), 0, 'retry-token-1']);
  // The answer was lost on the network and the device sends the same call again.
  const again = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', html, hash(html), 0, 'retry-token-1']);
  assert.equal(again.duplicate, true);
  assert.equal(again.document_id, first.document_id, 'the same document, not a copy');

  const list1 = await list(db, 5, orgA, 'school-teacher');
  assert.equal(list1.documents.length, 1, 'only one document exists');
  // The same text sent without a token is still not a new revision.
  const same = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', html, hash(html), 1, null]);
  assert.equal(same.status, 'unchanged');
  const list2 = await list(db, 5, orgA, 'school-teacher');
  assert.equal(list2.documents[0].revision, 1);
  assert.equal((await revisions(db, first.document_id)).length, 1);
  await db.close();
});

test('a stale delete cannot destroy newer work, and deletion is soft', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const v1 = '<p>1</p>';
  const doc = await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', v1, hash(v1), 0, null]);
  const v2 = '<p>2</p>';
  await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', v2, hash(v2), 1, null]);

  // The PC still thinks the document is at revision 1.
  const stale = await remove(db, 5, doc.document_id, 1);
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 'conflict');

  // At the right revision it is deleted, but the bytes stay.
  const deleted = await remove(db, 5, doc.document_id, 2);
  assert.equal(deleted.ok, true);
  const after = await list(db, 5, orgA, 'school-teacher', true);
  assert.equal(after.documents[0].deleted, true);
  assert.equal(after.documents[0].html, v2, 'the text is still there after the delete');
  // A device that still has the text can no longer push it over a deleted document.
  const v3 = '<p>3</p>';
  await assert.rejects(push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', v3, hash(v3), 2, null]), { code: 'P0001' });
  await db.close();
});

test('a refused write leaves the server exactly as it was', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const v1 = '<p>нормальное</p>';
  await push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', v1, hash(v1), 0, null]);
  // Bad inputs are refused before anything is written.
  await assert.rejects(push(db, 5, ['doc-1', orgA, 'school-teacher', 'Д', '', 'not-a-hash', 1, null]), { code: '22023' });
  // A position that is not held is refused, and that write must not land either.
  await assert.rejects(push(db, 5, ['doc-1', orgA, 'school-director', 'Д', '<p>чужое</p>', hash('<p>чужое</p>'), 1, null]), { code: '42501' });
  const after = await list(db, 5, orgA, 'school-teacher', true);
  assert.equal(after.documents.length, 1);
  assert.equal(after.documents[0].html, v1);
  assert.equal(after.documents[0].revision, 1);
  await db.close();
});

test('a document that is too large is refused instead of being truncated', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const huge = 'x'.repeat(8000001);
  await assert.rejects(push(db, 5, ['doc-big', orgA, 'school-teacher', 'Д', huge, hash(huge), 0, null]), { code: '22023' });
  const after = await list(db, 5, orgA, 'school-teacher');
  assert.equal(after.documents.length, 0);
  await db.close();
});

test('a queue of offline edits sent after reconnecting ends as one document with the last text', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  // Three edits made with no internet, waiting in the device's queue in the order they happened.
  const queue = ['<p>черновик</p>', '<p>черновик 2</p>', '<p>тайёр</p>'].map((html, i) => ({
    html, hash: hash(html), base: i, token: `queue-token-${i}`,
  }));

  const answers = [];
  for (const item of queue) {
    answers.push(await push(db, 5, ['doc-q', orgA, 'school-teacher', 'Дарси нав', item.html, item.hash, item.base, item.token]));
  }
  assert.deepEqual(answers.map(a => a.status), ['created', 'updated', 'updated']);
  assert.deepEqual(answers.map(a => a.revision), [1, 2, 3]);

  const after = await list(db, 5, orgA, 'school-teacher', true);
  assert.equal(after.documents.length, 1, 'the queue is one document, not three');
  assert.equal(after.documents[0].html, '<p>тайёр</p>');
  assert.equal(after.documents[0].revision, 3);
  const history = await revisions(db, after.documents[0].document_id);
  assert.deepEqual(history.map(r => r.html), queue.map(q => q.html));
  await db.close();
});

test('the whole queue sent again after a dropped connection changes nothing', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const first = '<p>1</p>';
  const second = '<p>2</p>';
  // The first item reached the server, the answer never came back, the second never left.
  const stored = await push(db, 5, ['doc-r', orgA, 'school-teacher', 'Д', first, hash(first), 0, 'again-token-1']);

  // After reconnecting the device sends its queue from the beginning, tokens unchanged.
  const retry1 = await push(db, 5, ['doc-r', orgA, 'school-teacher', 'Д', first, hash(first), 0, 'again-token-1']);
  const retry2 = await push(db, 5, ['doc-r', orgA, 'school-teacher', 'Д', second, hash(second), 1, 'again-token-2']);
  assert.equal(retry1.duplicate, true);
  assert.equal(retry1.document_id, stored.document_id);
  assert.equal(retry2.status, 'updated');
  assert.equal(retry2.document_id, stored.document_id);

  // And the queue is drained: nothing is pending, nothing is duplicated, nothing is lost.
  const after = await list(db, 5, orgA, 'school-teacher', true);
  assert.equal(after.documents.length, 1);
  assert.equal(after.documents[0].revision, 2);
  assert.equal(after.documents[0].html, second);
  assert.deepEqual((await revisions(db, stored.document_id)).map(r => r.html), [first, second]);
  await db.close();
});


test('all sync operations enforce paid personal time, held positions and account status', async () => {
  const db = await boot();
  try {
    const { orgA } = await fixture(db);
    const v1='<p>original</p>',v2='<p>other</p>';
    const doc=await push(db,5,['guard-doc',orgA,'school-teacher','x',v1,hash(v1),0,'guard-token']);
    await push(db,5,['guard-doc',orgA,'school-teacher','x',v2,hash(v2),0,'guard-token-2']);
    const checkBlocked = async () => {
      await assert.rejects(list(db,5,orgA,'school-teacher',true),{code:'42501'});
      await assert.rejects(push(db,5,['guard-doc',orgA,'school-teacher','x',v1,hash(v1),1,'guard-token-3']),{code:'42501'});
      await assert.rejects(resolve(db,5,doc.document_id,'device'),{code:'42501'});
      await assert.rejects(remove(db,5,doc.document_id,1),{code:'42501'});
    };
    // At the exact expiry boundary, even with a school licence, access fails.
    await db.exec('begin');
    await db.query("update public.school_memberships set subscription_expires_at=now() where user_id=$1 and organization_id=$2",[uid(5),orgA]);
    await db.query('select set_config($1,$2,false)', ['request.jwt.claims', JSON.stringify({ sub: uid(5), role: 'authenticated' })]);
    const boundary = await rows(db, "select smartmaktab_private.can_sync_local_documents($1,'school-teacher') allowed", [orgA]);
    assert.equal(boundary[0].allowed,false, 'exact expiry is denied');
    await db.exec('rollback');
    await db.query("update public.school_memberships set subscription_expires_at=now()-interval '1 second' where user_id=$1 and organization_id=$2",[uid(5),orgA]);
    await checkBlocked();
    await db.query("update public.school_memberships set subscription_expires_at=now()+interval '30 days',subscription_test_locked=true where user_id=$1 and organization_id=$2",[uid(5),orgA]);
    await checkBlocked();
    await db.query("update public.school_memberships set subscription_test_locked=false,account_active=false where user_id=$1 and organization_id=$2",[uid(5),orgA]);
    await checkBlocked();
    await db.query("update public.school_memberships set account_active=true where user_id=$1 and organization_id=$2",[uid(5),orgA]);
    await db.query("insert into public.user_profiles(user_id,is_blacklisted) values ($1,true) on conflict(user_id) do update set is_blacklisted=true",[uid(5)]);
    await checkBlocked();
    await db.query("update public.user_profiles set is_blacklisted=false where user_id=$1",[uid(5)]);
    // A profile entry is not a held/paid position, and missing primary is not a wildcard.
    await db.query("update public.school_memberships set primary_position=null, extra_positions='{}', position_profiles=$3::jsonb where user_id=$1 and organization_id=$2",[uid(5),orgA,JSON.stringify({'school-teacher':{}})]);
    await checkBlocked();
    await db.query("update public.school_memberships set max_extra_positions=1,extra_positions=array['school-teacher'] where user_id=$1 and organization_id=$2",[uid(5),orgA]);
    assert.equal((await list(db,5,orgA,'school-teacher',true)).documents.length,1);
  } finally { await db.close(); }
});

test('unresolved conflicts and hash collisions never discard or falsely accept document text', async () => {
  const db = await boot();
  try {
    const { orgA } = await fixture(db);
    const first='<p>first</p>', second='<p>second</p>', third='<p>third</p>';
    const doc=await push(db,5,['conflict-guard',orgA,'school-teacher','Title',first,hash(first),0,'guard-base']);
    const pending=await push(db,5,['conflict-guard',orgA,'school-teacher','Title',second,hash(second),0,'guard-conflict']);
    assert.equal(pending.status,'conflict');
    await assert.rejects(push(db,5,['conflict-guard',orgA,'school-teacher','Title',third,hash(third),1,'guard-third']),/document_conflict_pending/);
    await assert.rejects(push(db,5,['conflict-guard',orgA,'school-teacher','Title',first,hash(first),1,'guard-base']),/document_conflict_pending/);
    const items=(await list(db,5,orgA,'school-teacher',true)).documents;
    assert.equal(items[0].html,first);
    assert.equal(items[0].conflict_html,second);
    await resolve(db,5,doc.document_id,'server');
    await assert.rejects(push(db,5,['conflict-guard',orgA,'school-teacher','Title',third,hash(first),1,'collision-token']),/content_hash_collision/);
    const renamed=await push(db,5,['conflict-guard',orgA,'school-teacher','New title',first,hash(first),1,'guard-base']);
    assert.equal(renamed.status,'updated');
    assert.equal((await list(db,5,orgA,'school-teacher',true)).documents[0].title,'New title');
  } finally { await db.close(); }
});

test('checked conflict resolution locks and verifies both exact versions and permits safe retries', async () => {
  const db=await boot();
  try {
    const {orgA}=await fixture(db);
    const server='<p>server</p>', device='<p>device</p>';
    const doc=await push(db,5,['checked-doc',orgA,'school-teacher','Title',server,hash(server),0,'checked-create']);
    await push(db,5,['checked-doc',orgA,'school-teacher','Title',device,hash(device),0,'checked-conflict']);
    const checked=(n,overrides={})=>{
      const a={id:doc.document_id,choice:'device',revision:1,server,serverHash:hash(server),title:'Title',device,deviceHash:hash(device),...overrides};
      return asUser(db,n,()=>rows(db,'select public.sync_local_document_resolve_checked($1,$2,$3,$4,$5,$6,$7,$8) r',[a.id,a.choice,a.revision,a.server,a.serverHash,a.title,a.device,a.deviceHash])).then(r=>r[0].r);
    };
    for (const wrong of [{revision:2},{server:'different'},{device:'different'},{deviceHash:'different'},{title:'different'}]) {
      await assert.rejects(checked(5,wrong),/conflict_version_changed/);
      const row=(await list(db,5,orgA,'school-teacher',true)).documents[0];
      assert.equal(row.html,server); assert.equal(row.conflict_html,device);
    }
    await assert.rejects(checked(6),{code:'42501'});
    const resolved=await checked(5);
    assert.equal(resolved.status,'kept_device'); assert.equal(resolved.revision,2);
    assert.equal((await checked(5)).status,'no_conflict');
    const row=(await list(db,5,orgA,'school-teacher',true)).documents[0];
    assert.equal(row.html,device); assert.equal(row.has_conflict,false);
    await db.query("update public.school_memberships set subscription_expires_at=now()-interval '1 second' where user_id=$1 and organization_id=$2",[uid(5),orgA]);
    await assert.rejects(checked(5),{code:'42501'});
  } finally { await db.close(); }
});

test('checked deletion refuses missing revisions and unresolved conflicts and safely retries', async () => {
  const db=await boot();
  try {
    const {orgA}=await fixture(db);
    const a='<p>first</p>',b='<p>other</p>';
    const doc=await push(db,5,['checked-delete',orgA,'school-teacher','Title',a,hash(a),0,'check-delete-create']);
    const checked=(n,revision)=>asUser(db,n,()=>rows(db,'select public.sync_local_document_delete_checked($1,$2) r',[doc.document_id,revision])).then(r=>r[0].r);
    assert.equal((await checked(5,null)).status,'conflict');
    assert.equal((await checked(5,2)).status,'conflict');
    await push(db,5,['checked-delete',orgA,'school-teacher','Title',b,hash(b),0,'check-delete-conflict']);
    assert.equal((await checked(5,1)).status,'conflict');
    let row=(await list(db,5,orgA,'school-teacher',true)).documents[0];
    assert.equal(row.deleted,false); assert.equal(row.conflict_html,b);
    await assert.rejects(checked(6,1),{code:'42501'});
    await resolve(db,5,doc.document_id,'server');
    assert.equal((await checked(5,1)).status,'deleted');
    assert.equal((await checked(5,1)).status,'deleted');
    const history=await revisions(db,doc.document_id);
    assert.equal(history.filter(r=>r.source==='delete').length,1);
    row=(await list(db,5,orgA,'school-teacher',true)).documents[0];
    assert.equal(row.deleted,true); assert.equal(row.html,a);
  } finally { await db.close(); }
});

test('conflict_title preserves device title across conflicts and legacy RPC sunset switch works with instant rollback', async () => {
  const db = await boot();
  try {
    const { orgA } = await fixture(db);
    const serverHtml = '<p>server text</p>';
    const deviceHtml = '<p>device text</p>';
    const created = await push(db, 5, ['title-conflict-doc', orgA, 'school-teacher', 'Server Title', serverHtml, hash(serverHtml), 0, 'tok-title-1']);
    assert.equal(created.title, 'Server Title');

    const conflict = await push(db, 5, ['title-conflict-doc', orgA, 'school-teacher', 'Device Renamed Title', deviceHtml, hash(deviceHtml), 0, 'tok-title-2']);
    assert.equal(conflict.status, 'conflict');
    assert.equal(conflict.title, 'Server Title');
    assert.equal(conflict.conflict_title, 'Device Renamed Title');

    const listed = (await list(db, 5, orgA, 'school-teacher', true)).documents[0];
    assert.equal(listed.title, 'Server Title');
    assert.equal(listed.conflict_title, 'Device Renamed Title');

    // Legacy 2-arg resolve refuses when conflict_title differs from server title so device title cannot be silently lost.
    await assert.rejects(resolve(db, 5, created.document_id, 'device'), /conflict_title_requires_checked_rpc/);

    // 9-arg checked resolve applies p_device_title on keep_device and clears conflict_title.
    const resolved = await asUser(db, 5, () =>
      rows(db, 'select public.sync_local_document_resolve_checked($1,$2,$3,$4,$5,$6,$7,$8,$9) r', [
        created.document_id, 'device', 1, serverHtml, hash(serverHtml), 'Server Title', deviceHtml, hash(deviceHtml), 'Device Renamed Title',
      ]),
    ).then(r => r[0].r);
    assert.equal(resolved.status, 'kept_device');
    assert.equal(resolved.title, 'Device Renamed Title');
    const afterResolve = (await list(db, 5, orgA, 'school-teacher', true)).documents[0];
    assert.equal(afterResolve.title, 'Device Renamed Title');
    assert.equal(afterResolve.conflict_title, null);
    assert.equal(afterResolve.has_conflict, false);

    // Phase 2 legacy RPC switchover disables legacy RPCs while _checked RPCs keep working, and rolls back cleanly.
    await db.query('select smartmaktab_private.set_legacy_local_document_rpcs(false)');
    await assert.rejects(remove(db, 5, created.document_id, 2), /legacy_rpc_deprecated_use_checked/);
    const checkedDel = await asUser(db, 5, () =>
      rows(db, 'select public.sync_local_document_delete_checked($1,$2) r', [created.document_id, 2]),
    ).then(r => r[0].r);
    assert.equal(checkedDel.status, 'deleted');
    await db.query('select smartmaktab_private.set_legacy_local_document_rpcs(true)');
    assert.equal((await remove(db, 5, created.document_id, 2)).status, 'deleted');
  } finally {
    await db.close();
  }
});



test('sync migrations apply when SQL editor preserves Windows CRLF line endings', async () => {
  const db=await boot({crlf:true});
  try {
    const {orgA}=await fixture(db);
    const first='<p>first</p>',second='<p>other</p>';
    const doc=await push(db,5,['crlf-guard',orgA,'school-teacher','Title',first,hash(first),0,'crlf-create']);
    assert.equal((await push(db,5,['crlf-guard',orgA,'school-teacher','Title',second,hash(second),0,'crlf-conflict'])).status,'conflict');
    await assert.rejects(push(db,5,['crlf-guard',orgA,'school-teacher','Title','<p>third</p>',hash('<p>third</p>'),1,'crlf-third']),/document_conflict_pending/);
    await db.query("update public.school_memberships set subscription_expires_at=now()-interval '1 second' where user_id=$1 and organization_id=$2",[uid(5),orgA]);
    await assert.rejects(resolve(db,5,doc.document_id,'device'),{code:'42501'});
    await assert.rejects(remove(db,5,doc.document_id,1),{code:'42501'});
  } finally { await db.close(); }
});
