// The whole way a document travels: this computer → a file → a phone → the account.
//
// The point of this test is that each step is done by the real code and checked against the
// previous one, not simulated around:
//   * the file is written by `shared/pc-to-phone.mjs` (the code the PC runs in the interface);
//   * the phone side is `tests/helpers/phone-receiver.cjs`, which is a line-for-line port of the
//     Android class `PcPhoneTransfer.java` (same checks, same order, same key derivation, same
//     limits) — the Android class itself is compiled in CI and tested on the JVM with a file
//     written by the PC; what this test adds is the other half: the real server;
//   * the server is the real SQL of `supabase/migrations`, run in PGlite, with the real
//     `sync_local_document_push` under the real role and claims.
//
// Covered here, because these are the ways the transfer can lie:
//   1. the happy path, and that the PC marks a document sent only after the phone's answer;
//   2. a phone signed in to another account refuses the file and stores nothing;
//   3. a damaged file, a wrong code and a file with a cheaper key derivation are all refused;
//   4. the same file received twice puts nothing twice into the queue and creates no second
//      document on the server;
//   5. a lost network leaves the queue intact, and a later send succeeds;
//   6. a conflict keeps BOTH versions on the server, is reported as a conflict, and the PC does
//      not call the document sent.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { buildEnvelope, applyPhoneAnswer, readEnvelope, buildPhoneAnswer, createPhoneAnswerLoader } from '../shared/pc-to-phone.mjs';
import { localDocsKey, LOCAL_DOCS_FORMAT, LOCAL_DOCS_VERSION } from '../shared/local-docs.mjs';
import { createPhoneReceiver } from './helpers/phone-receiver.cjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase/migrations');

function preamble() {
  const source = readFileSync(path.join(ROOT, 'tests/stage5-payments-import.test.mjs'), 'utf8');
  const marker = 'const PREAMBLE_SQL =';
  const start = source.indexOf(marker) + marker.length;
  // eslint-disable-next-line no-eval
  return eval(source.slice(start, source.indexOf('`;', start) + 2).trim());
}

async function boot() {
  const db = new PGlite();
  await db.exec(preamble());
  for (const file of readdirSync(MIGRATIONS_DIR).filter(name => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
      .replace(/^create extension if not exists pgcrypto.*$/gim, '-- pgcrypto skipped in pglite');
    await db.exec(sql);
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
  let a = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return a.toString(16).padStart(8, '0').repeat(2);
};

// The teacher (user 5) works in school A. A stranger (user 6) is a member of nothing.
async function fixture(db) {
  await db.exec(`insert into auth.users(id,email) values ('${uid(1)}','dev@example.test'),('${uid(5)}','teacher@example.test'),('${uid(6)}','outsider@example.test')`);
  await db.exec(`insert into smartmaktab_private.platform_developers(user_id) values ('${uid(1)}')`);
  const orgA = (await asUser(db, 1, () => rows(db, "select public.admin_upsert_organization('Школа А','school',null,null,'Суғд','Хуҷанд','901') id")))[0].id;
  const orgB = (await asUser(db, 1, () => rows(db, "select public.admin_upsert_organization('Школа Б','school',null,null,'Суғд','Истаравшан','902') id")))[0].id;
  await asUser(db, 1, () => rows(db, "select public.admin_assign_membership($1,$2,'teacher','school-teacher')", [uid(5), orgA]));
  return { orgA, orgB };
}

// A test server: one function, over PGlite, with the caller's claims and role — exactly the
// boundary `sync_local_document_push` sees in production.
function server(db, userNumber) {
  const calls = [];
  return {
    calls,
    async rpc(functionName, args) {
      assert.equal(functionName, 'sync_local_document_push');
      calls.push(args);
      try {
        return await asUser(db, userNumber, () => rows(db,
          'select public.sync_local_document_push($1,$2,$3,$4,$5,$6,$7,$8) r',
          [args.p_client_doc_id, args.p_org_id, args.p_cabinet_id, args.p_title, args.p_html,
            args.p_content_hash, args.p_base_revision, args.p_client_token])).then(r => r[0].r);
      } catch (error) {
        // A refusal by the server is an answer, not a transport failure.
        return { ok: false, status: 'refused', message: error.message, code: error.code };
      }
    },
  };
}

const SCOPE = { userId: uid(5), organizationId: 'server-fixture', cabinetId: 'school-teacher' };

// The PC store, in the shape `local-docs.mjs` produces.
function pcStore(scope, documents) {
  const at = '2026-12-01T09:00:00.000Z';
  return {
    format: 'smartmaktab.local-docs.v1',
    scope: { ...scope },
    updatedAt: at,
    documents: documents.map((doc, index) => ({
      id: doc.id, title: doc.title, html: doc.html, contentHash: hash(doc.html),
      revision: 0, createdAt: at, updatedAt: at, order: index,
    })),
  };
}

// The store as `local-docs.mjs` writes it, so the answer is read through the real parser.
function cabinetStorage(store) {
  const key = localDocsKey(store.scope);
  const rows = new Map([[key, JSON.stringify({ version: LOCAL_DOCS_VERSION, folders: [], versions: [], remote: [], ...store, format: LOCAL_DOCS_FORMAT })]]);
  return {
    getItem: name => (rows.has(name) ? rows.get(name) : null),
    setItem: (name, value) => { rows.set(name, value); return true; },
    removeItem: name => { rows.delete(name); return true; },
    rows,
  };
}

// A storage backend in memory, in the shape the cabinet uses (getItem/setItem/removeItem).
function memoryStorage(seed = {}) {
  const rows = new Map(Object.entries(seed));
  return {
    getItem: key => (rows.has(key) ? rows.get(key) : null),
    setItem: (key, value) => { rows.set(key, value); return true; },
    removeItem: key => { rows.delete(key); return true; },
    rows,
  };
}

async function withScope(orgA) {
  return { userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' };
}

test('a document goes from this computer, through a file, through the phone, into the account', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const scope = await withScope(orgA);
  const store = pcStore(scope, [{ id: 'doc-1', title: 'Дарси 1', html: '<p>матини телефон</p>' }]);
  const built = await buildEnvelope({ store, scope, deviceLabel: 'Windows' });
  assert.equal(built.ok, true);

  // The file exists on disk before the phone sees it, as it would on a USB stick.
  const dir = mkdtempSync(path.join(tmpdir(), 'sm-transfer-'));
  const file = path.join(dir, built.fileName);
  writeFileSync(file, built.bytes, 'utf8');
  try {
    assert.equal(readFileSync(file, 'utf8'), built.bytes, 'the file on disk is what the PC built');

    // The phone: the same account, the code typed by a person, and the real server behind it.
    const phone = createPhoneReceiver();
    const account = scope;
    const accepted = phone.accept(readFileSync(file, 'utf8'), ` ${built.code.toLowerCase()} `, account);
    assert.equal(accepted.ok, true, `the phone accepts the file: ${accepted.reason || ''}`);
    assert.equal(accepted.documents, 1);

    const result = await phone.send(server(db, 5), account);
    assert.equal(result.sent, 1, 'the document was sent');
    assert.equal(result.remaining, 0, 'and nothing is left waiting');

    // The server has it, in the right scope, with the right text.
    const stored = await asUser(db, 5, () => rows(db, 'select public.sync_local_document_list($1,$2,true) r', [orgA, 'school-teacher'])).then(r => r[0].r);
    assert.equal(stored.documents.length, 1);
    assert.equal(stored.documents[0].html, '<p>матини телефон</p>');

    // Building and writing the file marks nothing as sent — the file alone proves nothing.
    assert.equal(store.documents[0].remoteId, undefined, 'the PC did not mark it sent by writing a file');
    const beforeAnswer = applyPhoneAnswer(store, { answer: { transferId: built.transferId, accepted: [], refused: [] } });
    assert.equal(beforeAnswer.accepted, 0);
    assert.equal(beforeAnswer.store.documents[0].remoteId, undefined, 'and an empty answer marks nothing either');

    // And only the phone's answer, with the server's ids, marks it sent — as a file the phone
    // saves, read back by the same code the cabinet uses.
    const answer = phone.answer(account, built.transferId);
    const answerFile = buildPhoneAnswer({ scope: account, transferId: built.transferId, accepted: answer.accepted, refused: answer.refused });
    assert.equal(answerFile.ok, true);
    const answerPath = path.join(dir, answerFile.fileName);
    writeFileSync(answerPath, answerFile.json, 'utf8');

    // Another transfer's answer marks nothing, even if it is well-formed.
    const strayAnswer = buildPhoneAnswer({
      scope: account, transferId: 'another-transfer',
      accepted: [{ clientDocId: 'doc-not-here', serverDocumentId: 'srv-9', revision: 1, contentHash: hash('<p>x</p>') }],
    });
    const caller = cabinetStorage({ ...store, format: undefined });
    const loader = createPhoneAnswerLoader({ storage: caller, scope, pick: async () => ({ text: strayAnswer.json, name: 'stray.json' }) });
    const stray = loader.acceptAnswer(strayAnswer.json);
    assert.equal(stray.ok, false);
    assert.equal(stray.reason, 'other_transfer', 'an answer for a document this cabinet does not have marks nothing');

    // The real one does.
    const applied = loader.acceptAnswer(readFileSync(answerPath, 'utf8'));
    assert.equal(applied.ok, true, `the answer is accepted: ${applied.reason || ''}`);
    assert.equal(applied.accepted, 1);
    assert.equal(applied.store.documents[0].remoteId, stored.documents[0].document_id);
    assert.equal(applied.store.documents[0].via, 'phone');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await db.close();
  }
});

test('a phone signed in to another account refuses the file, and stores nothing', async () => {
  const db = await boot();
  const { orgA, orgB } = await fixture(db);
  const scope = await withScope(orgA);
  const built = await buildEnvelope({ store: pcStore(scope, [{ id: 'doc-1', title: 'Дарси', html: '<p>махфӣ</p>' }]), scope });
  const phone = createPhoneReceiver();

  // Another person's phone, with the right code.
  const other = phone.accept(built.bytes, built.code, { userId: uid(6), organizationId: orgA, cabinetId: 'school-teacher' });
  assert.equal(other.ok, false);
  assert.equal(other.reason, 'scope_mismatch');
  // The same teacher, but the file is opened on a phone whose account is in another school.
  const otherSchool = phone.accept(built.bytes, built.code, { userId: uid(5), organizationId: orgB, cabinetId: 'school-teacher' });
  assert.equal(otherSchool.ok, false);
  assert.equal(otherSchool.reason, 'scope_mismatch');
  // And nothing was queued anywhere by those attempts.
  assert.equal(phone.pending({ userId: uid(6), organizationId: orgA, cabinetId: 'school-teacher' }).length, 0);
  assert.equal(phone.pending({ userId: uid(5), organizationId: orgB, cabinetId: 'school-teacher' }).length, 0);

  // The queue belongs to one scope, so a send attempted for a position that never received the
  // file finds nothing at all — a document cannot be moved to another position by asking.
  const mine = createPhoneReceiver();
  assert.equal(mine.accept(built.bytes, built.code, { userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' }).ok, true);
  const elsewhere = await mine.send(server(db, 5), { userId: uid(5), organizationId: orgA, cabinetId: 'school-director' });
  assert.equal(elsewhere.attempted, 0, 'nothing is waiting under the other position');
  assert.equal(elsewhere.sent, 0);
  assert.equal(mine.pending({ userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' }).length, 1, 'the document stays under its own position');

  // And if a phone tries to push into a position it does not hold, the server itself refuses.
  const forged = await server(db, 5).rpc('sync_local_document_push', {
    p_client_doc_id: 'doc-1', p_org_id: orgA, p_cabinet_id: 'school-director', p_title: 'Дарси',
    p_html: '<p>махфӣ</p>', p_content_hash: hash('<p>махфӣ</p>'), p_base_revision: 0, p_client_token: 'forged-token-1',
  });
  assert.equal(forged.ok, false);
  assert.match(String(forged.message), /sync scope denied/);
  await db.close();
});

test('a damaged file, a wrong code and a cheaper key derivation are refused without touching anything', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const scope = await withScope(orgA);
  const built = await buildEnvelope({ store: pcStore(scope, [{ id: 'doc-1', title: 'Дарси', html: '<p>матн</p>' }]), scope });
  const phone = createPhoneReceiver();
  const account = { userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' };

  assert.equal(phone.accept(built.bytes, 'AAA-AAA-AAA', account).reason, 'cannot_open');
  const damaged = built.bytes.replace(/"payload":"(.)/, (all, first) => `"payload":"${first === 'A' ? 'B' : 'A'}`);
  assert.equal(phone.accept(damaged, built.code, account).reason, 'cannot_open');
  const cheap = JSON.parse(built.bytes);
  cheap.header.iterations = 1000;
  assert.equal(phone.accept(JSON.stringify(cheap), built.code, account).reason, 'weak_kdf');
  const movedScope = JSON.parse(built.bytes);
  movedScope.header.scope.cabinetId = 'school-director';
  // Moving the plain header does not move a document: the scope inside the ciphertext is the
  // authority, and the server checks the position again on top of that.
  const moved = phone.accept(JSON.stringify(movedScope), built.code, { ...account, cabinetId: 'school-director' });
  assert.equal(moved.ok, false);
  assert.ok(['cannot_open', 'scope_mismatch'].includes(moved.reason), `refused, got ${moved.reason}`);

  assert.equal(phone.pending({ userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' }).length, 0);
  assert.equal((await asUser(db, 5, () => rows(db, 'select public.sync_local_document_list($1,$2,false) r', [orgA, 'school-teacher'])).then(r => r[0].r)).documents.length, 0);
  await db.close();
});

test('the same file twice creates no second document, and a lost answer is retried without a duplicate', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const scope = await withScope(orgA);
  const built = await buildEnvelope({ store: pcStore(scope, [{ id: 'doc-1', title: 'Дарси', html: '<p>такрор</p>' }]), scope });
  const account = { userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' };
  const phone = createPhoneReceiver();

  assert.equal(phone.accept(built.bytes, built.code, account).ok, true);
  const first = await phone.send(server(db, 5), account);
  assert.equal(first.sent, 1);

  // The person, unsure whether it worked, opens the same file again.
  assert.equal(phone.accept(built.bytes, built.code, account).ok, true);
  assert.equal(phone.accept(built.bytes, built.code, account).documents, 1);
  const again = await phone.send(server(db, 5), account);
  assert.equal(again.sent, 0, 'a file already received is not sent again');
  assert.equal(phone.pending(account).length, 0);

  const stored = await asUser(db, 5, () => rows(db, 'select public.sync_local_document_list($1,$2,false) r', [orgA, 'school-teacher'])).then(r => r[0].r);
  assert.equal(stored.documents.length, 1, 'one document, not two');
  assert.equal(stored.documents[0].revision, 1, 'and not a second revision either');

  // A document whose answer was lost: the queue kept it, the retry carries the same token, and
  // the server answers `unchanged`/`duplicate` instead of writing a new revision.
  const phone2 = createPhoneReceiver();
  assert.equal(phone2.accept(built.bytes, built.code, account).ok, true);
  const real = server(db, 5);
  const [queued] = phone2.pending(account);
  const firstPush = await real.rpc('sync_local_document_push', {
    p_client_doc_id: queued.clientDocId, p_org_id: orgA, p_cabinet_id: 'school-teacher',
    p_title: queued.title, p_html: queued.html, p_content_hash: queued.contentHash,
    p_base_revision: 0, p_client_token: queued.token,
  });
  const secondPush = await real.rpc('sync_local_document_push', {
    p_client_doc_id: queued.clientDocId, p_org_id: orgA, p_cabinet_id: 'school-teacher',
    p_title: queued.title, p_html: queued.html, p_content_hash: queued.contentHash,
    p_base_revision: 0, p_client_token: queued.token,
  });
  assert.equal(firstPush.status, 'unchanged');
  assert.ok(['unchanged', 'duplicate'].includes(secondPush.status), `retry answered ${secondPush.status}`);
  const revisions = await rows(db, 'select revision, source from public.user_local_document_revisions where document_id=$1 order by id', [stored.documents[0].document_id]);
  assert.equal(revisions.length, 1, 'a retry does not inflate the history');
  await db.close();
});

test('losing the network keeps the queue, and the next attempt sends the same text', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const scope = await withScope(orgA);
  const built = await buildEnvelope({ store: pcStore(scope, [{ id: 'doc-1', title: 'Дарси', html: '<p>бе шабака</p>' }]), scope });
  const account = { userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' };
  const phone = createPhoneReceiver();
  assert.equal(phone.accept(built.bytes, built.code, account).ok, true);

  const offline = { async rpc() { throw new Error('no network'); } };
  const failed = await phone.send(offline, account);
  assert.equal(failed.sent, 0);
  assert.equal(failed.failed, 1);
  assert.equal(phone.pending(account).length, 1, 'the document is still waiting');

  const online = await phone.send(server(db, 5), account);
  assert.equal(online.sent, 1, 'the same document goes through when the network returns');
  assert.equal(phone.pending(account).length, 0);
  await db.close();
});

test('a conflict keeps both versions, is not called sent, and the PC does not mark it either', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const scope = await withScope(orgA);
  const account = { userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' };

  // The teacher edits the same document on the phone-in-the-cloud first…
  const serverText = '<p>нусхаи сервер</p>';
  await asUser(db, 5, () => rows(db, 'select public.sync_local_document_push($1,$2,$3,$4,$5,$6,$7,$8) r',
    ['doc-1', orgA, 'school-teacher', 'Дарси', serverText, hash(serverText), 0, 'server-token-1']));

  // …and the PC had been editing its own copy with no internet.
  const store = pcStore(scope, [{ id: 'doc-1', title: 'Дарси', html: '<p>нусхаи компютер</p>' }]);
  const built = await buildEnvelope({ store, scope });
  const phone = createPhoneReceiver();
  assert.equal(phone.accept(built.bytes, built.code, account).ok, true);
  const result = await phone.send(server(db, 5), account);
  assert.equal(result.sent, 0);
  assert.equal(result.conflicts, 1, 'the phone reports a conflict, not a success');

  // Both versions are on the server: the stored one and the one the phone brought.
  const stored = await asUser(db, 5, () => rows(db, 'select public.sync_local_document_list($1,$2,true) r', [orgA, 'school-teacher'])).then(r => r[0].r);
  assert.equal(stored.documents.length, 1);
  assert.equal(stored.documents[0].html, serverText, 'the server text is not overwritten');
  assert.equal(stored.documents[0].has_conflict, true);
  // Both texts really are kept: the server's own in `html`, the one that lost in `conflict_html`,
  // and the text that lost is also in the revision history under its own source.
  const both = await rows(db, 'select html, conflict_html, conflict_revision from public.user_local_documents where id=$1', [stored.documents[0].document_id]);
  assert.equal(both[0].html, serverText, 'the server version is kept in place');
  assert.equal(both[0].conflict_html, '<p>нусхаи компютер</p>', 'and the version from the PC is kept beside it, not thrown away');
  const history = await rows(db, 'select source, html from public.user_local_document_revisions where document_id=$1 order by id', [stored.documents[0].document_id]);
  assert.ok(history.some(row => row.source === 'conflict_lost' && row.html === '<p>нусхаи компютер</p>'), 'the losing text is in the history too');

  // The answer for the PC says "conflict", so the PC does not pretend the text is in the account.
  const answer = phone.answer(account, built.transferId);
  assert.equal(answer.accepted.length, 0);
  assert.deepEqual(answer.refused.map(item => item.reason), ['conflict']);
  const applied = applyPhoneAnswer(store, { answer });
  assert.equal(applied.accepted, 0);
  assert.equal(applied.refused, 1);
  assert.equal(applied.store.documents[0].remoteId, undefined, 'not sent');
  assert.equal(phone.pending(account).length, 1, 'and it is still waiting for a person');
  await db.close();
});

test('the phone cannot send into another account, even with a valid file', async () => {
  const db = await boot();
  const { orgA } = await fixture(db);
  const scope = await withScope(orgA);
  const built = await buildEnvelope({ store: pcStore(scope, [{ id: 'doc-7', title: 'Дарси', html: '<p>чужой</p>' }]), scope });
  const phone = createPhoneReceiver();
  // The file is opened by the right account…
  assert.equal(phone.accept(built.bytes, built.code, { userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' }).ok, true);
  // …and the queue is that account's alone: a phone signed in as somebody else finds nothing to
  // send, so nothing can be pushed into another account by asking for it.
  const other = await phone.send(server(db, 6), { userId: uid(6), organizationId: orgA, cabinetId: 'school-teacher' });
  assert.equal(other.attempted, 0);
  assert.equal(other.sent, 0);

  // And forcing the push as the stranger is refused by the server, not by the client alone.
  const str = JSON.parse(phone.store.getItem(phone.pending({ userId: uid(5), organizationId: orgA, cabinetId: 'school-teacher' })[0].slot));
  const forced = await server(db, 6).rpc('sync_local_document_push', {
    p_client_doc_id: str.clientDocId, p_org_id: orgA, p_cabinet_id: 'school-teacher', p_title: str.title,
    p_html: str.html, p_content_hash: str.contentHash, p_base_revision: 0, p_client_token: 'forced-token-01',
  });
  assert.equal(forced.ok, false);
  assert.match(String(forced.message), /sync scope denied/);
  await assert.rejects(
    asUser(db, 6, () => rows(db, 'select public.sync_local_document_list($1,$2,false) r', [orgA, 'school-teacher'])),
    { code: '42501' },
    'a stranger cannot even ask what is in that scope',
  );
  await db.close();
});

test('raesat cabinets, offline-edited & title-renamed docs, baseRevision propagation, and document_deleted / conflict_pending guards work end-to-end', async () => {
  const db = await boot();
  try {
    const { orgA } = await fixture(db);
    // 1. Grant user 5 raesat-head on orgA and verify raesat-* envelope + phone receiver + server push.
    await db.query(
      "update public.school_memberships set max_extra_positions=2, extra_positions=array['raesat-head','office-head'] where user_id=$1 and organization_id=$2",
      [uid(5), orgA],
    );
    const raesatScope = { userId: uid(5), organizationId: orgA, cabinetId: 'raesat-head' };
    const raesatBuilt = await buildEnvelope({
      store: {
        format: LOCAL_DOCS_FORMAT,
        version: LOCAL_DOCS_VERSION,
        scope: raesatScope,
        documents: [
          {
            id: 'doc-raesat-1',
            title: 'Фармоиши раёсат',
            html: '<p>Қарори раёсат</p>',
            contentHash: hash('<p>Қарори раёсат</p>'),
            revision: null,
            updatedAt: '2026-12-04T11:00:00.000Z',
          },
        ],
        versions: [],
      },
      scope: raesatScope,
    });
    assert.equal(raesatBuilt.ok, true);
    assert.equal(raesatBuilt.documents, 1, 'offline-created/edited document with revision===null is exported');

    const phone = createPhoneReceiver();
    assert.equal(phone.accept(raesatBuilt.bytes, raesatBuilt.code, raesatScope).ok, true);
    const sentRaesat = await phone.send(server(db, 5), raesatScope);
    assert.equal(sentRaesat.sent, 1);

    // 2. Base-revision propagation & title-only rename:
    // Cloud starts at rev 1, advances to rev 2 on another device; PC only knew rev 1 and edited offline -> conflict detected (never silently overwritten!).
    const teacherScope = await withScope(orgA);
    const v1 = '<p>rev1</p>', v2 = '<p>rev2 on cloud</p>', pcOfflineEdit = '<p>pc edit based on rev1</p>';
    const srv = server(db, 5);
    const initial = await srv.rpc('sync_local_document_push', {
      p_client_doc_id: 'doc-base-rev', p_org_id: orgA, p_cabinet_id: 'school-teacher',
      p_title: 'Ибтидоӣ', p_html: v1, p_content_hash: hash(v1), p_base_revision: 0, p_client_token: 'base-tok-0001',
    });
    assert.equal(initial.ok, true);
    const second = await srv.rpc('sync_local_document_push', {
      p_client_doc_id: 'doc-base-rev', p_org_id: orgA, p_cabinet_id: 'school-teacher',
      p_title: 'Ибтидоӣ', p_html: v2, p_content_hash: hash(v2), p_base_revision: 1, p_client_token: 'base-tok-0002',
    });
    assert.equal(second.ok, true);

    const pcEditedStore = {
      format: LOCAL_DOCS_FORMAT,
      version: LOCAL_DOCS_VERSION,
      scope: teacherScope,
      documents: [
        {
          id: 'doc-base-rev',
          title: 'Номи нав дар ПК',
          remoteTitle: 'Ибтидоӣ',
          html: pcOfflineEdit,
          contentHash: hash(pcOfflineEdit),
          remoteId: initial.document_id,
          remoteRevision: 1,
          remoteHash: hash(v1),
          updatedAt: '2026-12-04T12:00:00.000Z',
        },
      ],
      versions: [],
    };
    const editEnv = await buildEnvelope({ store: pcEditedStore, scope: teacherScope });
    assert.equal(editEnv.ok, true);
    assert.equal(phone.accept(editEnv.bytes, editEnv.code, teacherScope).ok, true);
    const conflictSend = await phone.send(srv, teacherScope);
    assert.equal(conflictSend.conflicts, 1, 'baseRevision=1 triggers conflict against cloud rev 2 instead of overwriting');

    // Re-importing a fresh envelope for the same doc while conflict is pending is refused as conflict_pending!
    const secondEditEnv = await buildEnvelope({ store: pcEditedStore, scope: teacherScope });
    const retryAccept = phone.accept(secondEditEnv.bytes, secondEditEnv.code, teacherScope);
    assert.equal(retryAccept.ok, false);
    assert.equal(retryAccept.reason, 'conflict_pending');

    // 3. Server-deleted document returns document_deleted (not misleading conflict) and keeps item preserved in phone queue!
    const delInit = await srv.rpc('sync_local_document_push', {
      p_client_doc_id: 'doc-del-1', p_org_id: orgA, p_cabinet_id: 'school-teacher',
      p_title: 'Ҳуҷҷати ҳазфшуда', p_html: '<p>before del</p>', p_content_hash: hash('<p>before del</p>'),
      p_base_revision: 0, p_client_token: 'del-tok-0001',
    });
    assert.equal(delInit.ok, true);
    await asUser(db, 5, () => rows(db, 'select public.sync_local_document_delete_checked($1,$2) r', [delInit.document_id, 1]));
    const delEnv = await buildEnvelope({
      store: {
        format: LOCAL_DOCS_FORMAT,
        version: LOCAL_DOCS_VERSION,
        scope: teacherScope,
        documents: [{ id: 'doc-del-1', title: 'Ҳуҷҷати ҳазфшуда', html: '<p>pc copy</p>', contentHash: hash('<p>pc copy</p>'), remoteRevision: 1 }],
        versions: [],
      },
      scope: teacherScope,
    });
    const delPhone = createPhoneReceiver();
    assert.equal(delPhone.accept(delEnv.bytes, delEnv.code, teacherScope).ok, true);
    const delSend = await delPhone.send(srv, teacherScope);
    assert.equal(delSend.sent, 0);
    assert.equal(delSend.conflicts, 0);
    const delAns = delPhone.answer(teacherScope, delEnv.transferId);
    assert.ok(delAns.refused.some(r => r.clientDocId === 'doc-del-1' && r.reason === 'document_deleted'));
    const preservedInQueue = delPhone.pending(teacherScope).find(d => d.clientDocId === 'doc-del-1');
    assert.equal(preservedInQueue?.serverDeleted, true);
  } finally {
    await db.close();
  }
});

