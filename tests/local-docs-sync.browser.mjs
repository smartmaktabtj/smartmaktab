// The retired local-documents interface stays hidden while previously queued documents can
// still sync to the account automatically when connectivity returns.
//
// The browser talks to a stand-in server in this process that answers exactly the way
// `sync_local_document_push` does. That function itself is checked against a real database in
// tests/local-document-sync.test.mjs; here the subject is the path a person takes: write a
// document with no internet, press "send", lose the connection, press again, and read what the
// interface actually says.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchPersistent } from './helpers/launch.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';
const SYNC_ORIGIN = 'https://sync.test.local';

// The server, in the test process: rows, tokens, base revisions, and switches for "offline"
// and "this person is not allowed", which is what the real function raises for a scope that is
// not held.
function server() {
  const rows = new Map();
  const tokens = new Map();
  const calls = [];
  const state = { online: true, refuse: false };
  const key = args => `${args.p_org_id}|${args.p_cabinet_id}|${args.p_client_doc_id}`;
  const id = k => `srv-${k}`;
  const api = {
    calls,
    rows,
    state,
    setRow(clientDocId, html, contentHash) {
      const k = [...rows.keys()].find(item => item.endsWith(`|${clientDocId}`));
      if (!k) throw new Error(`no server row for ${clientDocId}`);
      const row = rows.get(k);
      row.html = html;
      row.content_hash = contentHash;
      row.revision += 1;
      return row;
    },
    handle(fn, args) {
      calls.push({ fn, args });
      if (!state.online) throw new Error('Failed to fetch');
      if (state.refuse) {
        const error = new Error('sync scope denied');
        error.status = 403;
        throw error;
      }
      if (fn === 'sync_local_document_push') {
        if (args.p_client_token && tokens.has(args.p_client_token)) {
          const row = rows.get(key(args));
          return { ok: true, duplicate: true, status: 'unchanged', document_id: id(key(args)), revision: row.revision, content_hash: row.content_hash };
        }
        let row = rows.get(key(args));
        if (!row) {
          row = { title: args.p_title, html: args.p_html, content_hash: args.p_content_hash, revision: 1, conflict_html: null };
          rows.set(key(args), row);
          if (args.p_client_token) tokens.set(args.p_client_token, key(args));
          return { ok: true, duplicate: false, status: 'created', document_id: id(key(args)), revision: 1, content_hash: args.p_content_hash };
        }
        if (row.html === args.p_html && row.title === args.p_title) {
          return { ok: true, duplicate: false, status: 'unchanged', document_id: id(key(args)), revision: row.revision, content_hash: row.content_hash };
        }
        if (args.p_base_revision !== row.revision) {
          row.conflict_html = args.p_html;
          row.conflict_hash = args.p_content_hash;
          return {
            ok: true, duplicate: false, status: 'conflict', document_id: id(key(args)),
            revision: row.revision, content_hash: row.content_hash, stored_hash: row.content_hash,
            sent_hash: args.p_content_hash, stored_html: row.html, kept_both: true,
          };
        }
        row.html = args.p_html;
        row.title = args.p_title;
        row.content_hash = args.p_content_hash;
        row.revision += 1;
        if (args.p_client_token) tokens.set(args.p_client_token, key(args));
        return { ok: true, duplicate: false, status: 'updated', document_id: id(key(args)), revision: row.revision, content_hash: args.p_content_hash };
      }
      if (fn === 'sync_local_document_resolve_checked') {
        const row = [...rows.entries()].find(([k]) => id(k) === args.p_document_id)?.[1];
        if (!row) throw new Error('document not found');
        if (row.conflict_html === null) return {ok:true,status:'no_conflict',revision:row.revision};
        if (row.revision !== args.p_revision || row.title !== args.p_title || row.html !== args.p_server_html || row.content_hash !== args.p_server_hash || row.conflict_html !== args.p_device_html || row.conflict_hash !== args.p_device_hash) throw new Error('conflict_version_changed');
        if (args.p_choice === 'device') {
          row.html = row.conflict_html;
          row.content_hash = row.conflict_hash;
          if (typeof args.p_device_title === 'string' && args.p_device_title) row.title = args.p_device_title;
          row.revision += 1;
        }
        row.conflict_html=null; row.conflict_hash=null;
        return {ok:true,status:args.p_choice === 'device' ? 'kept_device' : 'kept_server',revision:row.revision,content_hash:row.content_hash};
      }
      if (fn === 'sync_local_document_list') return {ok:true,documents:[...rows.entries()].filter(([k])=>k.startsWith(`${args.p_org_id}|${args.p_cabinet_id}|`)).map(([k,row])=>({document_id:id(k),client_doc_id:k.split('|')[2],title:row.title,revision:row.revision,content_hash:row.content_hash,html:row.html,conflict_html:row.conflict_html,has_conflict:row.conflict_html!==null,deleted:false}))};
      if (fn === 'sync_local_document_delete_checked') return { ok: true, status: 'deleted', revision: args.p_revision };
      if (fn === 'sync_local_document_delete') return { ok: true, status: 'deleted' };
      throw new Error(`unexpected rpc ${fn}`);
    },
  };
  return api;
}

async function start(profileDir, { online = false } = {}) {
  const fake = server();
  fake.state.online = online;
  const context = await launchPersistent(profileDir, {
    viewport: { width: 1000, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(20000);
  await page.route('https://waorfkkavzzpbrsvjjln.supabase.co/**', route => route.abort('failed'));
  await page.route(`${SYNC_ORIGIN}/**`, async route => {
    const url = new URL(route.request().url());
    const match = /\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url.pathname);
    if (!match) return route.abort('failed');
    const args = JSON.parse(route.request().postData() || '{}');
    try {
      const answer = fake.handle(match[1], args);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
    } catch (error) {
      if (!fake.state.online) return route.abort('failed');
      return route.fulfill({ status: error.status || 400, contentType: 'application/json', body: JSON.stringify({ message: error.message }) });
    }
  });
  await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
  await page.evaluate(async ({ SCHOOL, OWNER, origin }) => {
    localStorage.clear();
    localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': SCHOOL }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: OWNER, organizationId: SCHOOL, primaryPosition: 'school-teacher' }));
    localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'offline-test', user: { id: OWNER }, expires_at: Math.floor(Date.now() / 1000) + 3600 }));
    localStorage.setItem('sm:cloud-config-override', JSON.stringify({ url: origin, publishableKey: 'test-key' }));
    const { createLocalDocs } = await import('/shared/local-docs.mjs');
    const docs = createLocalDocs({ storage: localStorage, scope: { userId: OWNER, organizationId: SCHOOL, cabinetId: 'school-teacher' } });
    const created = docs.createDocument({ title: 'Queued legacy document', html: '<p>saved before retiring the local pane</p>' });
    if (!created.ok) throw new Error(`seed_failed:${created.reason}`);
  }, { SCHOOL, OWNER, origin: SYNC_ORIGIN });
  await page.reload();
  await page.waitForTimeout(2500);
  return { context, page, fake };
}

const localStore = page => page.evaluate(() => {
  const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
  return key ? JSON.parse(localStorage.getItem(key)) : null;
});

test('the retired local-documents pane is hidden, but previously saved documents remain intact', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-sync-hidden-pane-'));
  let run = null;
  try {
    run = await start(profileDir);
    assert.equal(await run.page.locator('.sm-doc-tabs').getByText('Дар ин компютер').count(), 0);
    assert.equal(await run.page.locator('#smLocalPane, #smLocalNewDoc, #smLocalNewFolder, #smLocalCloudSync').count(), 0);
    const store = await localStore(run.page);
    assert.equal(store.documents.length, 1);
    assert.match(store.documents[0].html, /saved before retiring the local pane/);
  } finally {
    if (run) await run.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});

test('queued local edits automatically sync when the connection returns', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-sync-auto-'));
  let run = null;
  try {
    run = await start(profileDir, { online: false });
    assert.ok(run.fake.calls.some(call => call.fn === 'sync_local_document_push'), 'the app retried the saved queue on startup');
    assert.equal(run.fake.rows.size, 0, 'a failed request is not marked sent');

    run.fake.state.online = true;
    await run.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await run.page.waitForFunction(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
      const store = key && JSON.parse(localStorage.getItem(key));
      return Boolean(store?.documents?.[0]?.remoteId);
    });
    assert.equal(run.fake.rows.size, 1, 'the queued edit is sent without a button press');
  } finally {
    if (run) await run.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});
