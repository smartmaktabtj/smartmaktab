// Sending local documents to the account from the real interface: the button, a dead network, a
// retried send, a refusal, and a conflict with both versions kept.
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

async function start(profileDir) {
  const fake = server();
  const context = await launchPersistent(profileDir, {
    viewport: { width: 1000, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(20000);
  // The cloud itself is unreachable: the cabinet has to work without it, and one dead host must
  // not be confused with the sync host.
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
      // A dead network is a thrown fetch on this side too, exactly like a real one.
      if (!fake.state.online) return route.abort('failed');
      return route.fulfill({ status: error.status || 400, contentType: 'application/json', body: JSON.stringify({ message: error.message }) });
    }
  });
  await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
  await page.evaluate(({ SCHOOL, OWNER, origin }) => {
    localStorage.clear();
    localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': SCHOOL }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: OWNER, organizationId: SCHOOL, primaryPosition: 'school-teacher' }));
    localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'offline-test', user: { id: OWNER }, expires_at: Math.floor(Date.now() / 1000) + 3600 }));
    localStorage.setItem('sm:cloud-config-override', JSON.stringify({ url: origin, publishableKey: 'test-key' }));
  }, { SCHOOL, OWNER, origin: SYNC_ORIGIN });
  await page.reload();
  await page.waitForTimeout(2500);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar', { detail: { open: true } })));
  await page.waitForTimeout(800);
  await page.locator('.sm-doc-tabs .sm-doc-tab').nth(3).click();
  await page.locator('#smLocalNewDoc').waitFor();
  return { context, page, fake };
}

async function nameIt(page, value) {
  await page.locator('.sm-dlg-input').last().waitFor();
  await page.locator('.sm-dlg-input').last().fill(value);
  await page.locator('.sm-dlg-btn.primary').last().click();
  await page.waitForTimeout(600);
}

// A document written the way a person writes one: through the interface, in our Word. A save
// that the editor reports as failed (it says so in its own status line) must fail the test.
async function writeDocument(page, { title, text, edit = false }) {
  if (edit) {
    await page.locator('[data-open-doc]').first().click();
  } else {
    await page.locator('#smLocalNewDoc').click();
    await nameIt(page, title);
  }
  await page.locator('.sm-we-topbar').waitFor();
  await page.locator('[contenteditable="true"]').first().click();
  await page.keyboard.type(text);
  await page.locator('[data-we-save]').click();
  await page.waitForTimeout(1500);
  // Back to the list with the document in the store. The editor's own close button, then an
  // Escape as a safety net, so the list is really reachable again.
  await closeEditor(page);
  const state = await localStore(page);
  assert.ok(state?.documents?.length, 'the document is in the local store after saving');
}

async function closeEditor(page) {
  const modal = page.locator('.sm-we-modal');
  if (await modal.count()) {
    await page.locator('[data-we-close]').last().click({ force: true }).catch(() => {});
    await page.waitForTimeout(700);
    if (await modal.count()) await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  }
}

const localStore = page => page.evaluate(() => {
  const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
  return key ? JSON.parse(localStorage.getItem(key)) : null;
});

const noteText = page => page.locator('#smLocalSyncNote').innerText().catch(() => '');

test('with no connection the press sends nothing, and the interface says so instead of claiming success', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-sync-ui-offline-'));
  let run = null;
  try {
    run = await start(profileDir);
    await writeDocument(run.page, { title: 'Дарси 1', text: 'матни якум' });
    assert.equal(await run.page.locator('#smLocalSyncSend').isDisabled(), false, 'there is something to send');
    assert.match(await run.page.locator('#smLocalSyncSend').innerText(), /1/, 'the button says how many documents are waiting');

    run.fake.state.online = false;
    await run.page.locator('#smLocalSyncSend').click();
    await run.page.waitForTimeout(1500);
    assert.match(await noteText(run.page), /фиристода нашуд|не удалось отправить/i, 'the failure is named');
    const store = await localStore(run.page);
    assert.equal(store.documents.length, 1);
    assert.equal(store.documents[0].remoteId, null, 'it is not marked as sent');
    assert.equal(run.fake.rows.size, 0, 'the server received nothing');
  } finally {
    if (run) await run.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});

test('when the connection returns the press sends the document once, and a second press creates nothing', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-sync-ui-retry-'));
  let run = null;
  try {
    run = await start(profileDir);
    await writeDocument(run.page, { title: 'Дарси 1', text: 'матни якум' });
    run.fake.state.online = false;
    await run.page.locator('#smLocalSyncSend').click();
    await run.page.waitForTimeout(1200);

    run.fake.state.online = true;
    await run.page.locator('#smLocalSyncSend').click();
    await run.page.waitForTimeout(2500);
    assert.equal(run.fake.rows.size, 1, 'one document on the server');
    const store = await localStore(run.page);
    assert.ok(store.documents[0].remoteId, 'the computer now knows the server has it');
    assert.equal(store.documents[0].contentHash, store.documents[0].remoteHash);
    assert.match(await noteText(run.page), /Ҳама фиристода шуд|Всё отправлено/i);
    assert.equal(await run.page.locator('#smLocalSyncSend').isDisabled(), true, 'nothing is left to send');

    // A second press is impossible while there is nothing to send, and even a forced press
    // sends nothing: the queue is derived from the documents, and they are all acknowledged.
    const pushesBefore = run.fake.calls.filter(call => call.fn === 'sync_local_document_push').length;
    await run.page.locator('#smLocalSyncSend').click({ force: true }).catch(() => {});
    await run.page.waitForTimeout(800);
    assert.equal(run.fake.rows.size, 1, 'a second press cannot send a second copy');
    assert.equal(run.fake.calls.filter(call => call.fn === 'sync_local_document_push').length, pushesBefore, 'no further send was attempted');
  } finally {
    if (run) await run.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});

test('a refusal from the server is shown as a refusal, and the document is not marked as sent', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-sync-ui-refused-'));
  let run = null;
  try {
    run = await start(profileDir);
    await writeDocument(run.page, { title: 'Дарси 1', text: 'матни якум' });
    run.fake.state.refuse = true;
    await run.page.locator('#smLocalSyncSend').click();
    await run.page.waitForTimeout(1500);
    assert.match(await noteText(run.page), /scope denied/i, 'the server\'s own words, not a guess');
    const store = await localStore(run.page);
    assert.equal(store.documents[0].remoteId, null);
    assert.equal(run.fake.rows.size, 0);
  } finally {
    if (run) await run.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});

test('a conflict keeps both versions and asks the person; choosing the computer version sends it', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-sync-ui-conflict-'));
  let run = null;
  try {
    run = await start(profileDir);
    await writeDocument(run.page, { title: 'Дарси 1', text: 'версия як' });
    assert.equal(await run.page.locator('#smLocalSyncSend').isDisabled(), false, 'the written document is waiting to be sent');
    await run.page.locator('#smLocalSyncSend').click();
    await run.page.waitForTimeout(1500);
    assert.equal(run.fake.rows.size, 1);

    // The other device writes a newer text straight to the server.
    const docId = (await localStore(run.page)).documents[0].id;
    run.fake.setRow(docId, '<p>версия ду (телефон)</p>', 'aaaaaaaaaaaaaaaa');

    // This computer edits its copy and sends it: the server must not take it blindly.
    await writeDocument(run.page, { edit: true, text: ' версия се (компьютер)' });
    // The editor keeps the newest text in memory; the list behind it has to show what the save
    // actually wrote, otherwise a press would send the text from before the edit.
    await run.page.evaluate(() => document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar', { detail: { open: true } })));
    await run.page.waitForTimeout(1200);
    assert.equal(await run.page.locator('#smLocalSyncSend').isDisabled(), false, 'the edited text is waiting to be sent');
    await run.page.locator('#smLocalSyncSend').click();
    await run.page.waitForTimeout(2200);

    const row = [...run.fake.rows.values()][0];
    assert.match(row.html, /версия ду/, 'the server kept its own text');
    assert.match(row.conflict_html, /версия се/, 'and kept ours beside it');
    assert.equal(run.fake.rows.size, 1, 'no second document was created');

    // Both versions are on this computer too, and the interface asks which one to keep.
    const choices = run.page.locator('[data-conflict-for]');
    await choices.first().waitFor();
    assert.equal(await choices.count(), 1, 'the choice is offered');
    const versions = await run.page.evaluate(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
      return JSON.parse(localStorage.getItem(key)).versions.map(v => v.html);
    });
    assert.ok(versions.some(html => /версия ду/.test(html)), 'the server text is recoverable here');
    assert.ok(versions.some(html => /версия се/.test(html)), 'and so is ours');

    // The person keeps the computer version: it is sent, and the history keeps both.
    assert.equal(await run.page.locator('#smLocalSyncSend').isDisabled(), true, 'a conflict waits for the choice, it is not re-sent');
    await run.page.locator('[data-conflict-for] [data-resolve="local"]').first().click();
    await run.page.waitForTimeout(2500);
    const after = [...run.fake.rows.values()][0];
    assert.match(after.html, /версия се/, 'the chosen text is now the current one in the account');
    assert.equal(after.revision, 3);
    assert.ok(run.fake.calls.some(call => call.fn === 'sync_local_document_resolve_checked' && call.args.p_choice === 'device'));
    assert.equal(await run.page.locator('[data-conflict-for]').count(), 0, 'the question is answered');
  } finally {
    if (run) await run.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});

test('a document can be carried to a phone as a file, and the PC does not claim it was sent', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-sync-ui-phone-'));
  let run = null;
  try {
    run = await start(profileDir);
    await writeDocument(run.page, { title: 'Барои телефон', text: 'матини телефон' });
    const phone = run.page.locator('#smLocalPhoneSend');
    await phone.waitFor();
    assert.match(await phone.innerText(), /\(1\)/, 'one document can be carried');
    const download = run.page.waitForEvent('download');
    await phone.click();
    const file = await download;
    const saved = await file.path();
    const text = await (await import('node:fs/promises')).readFile(saved, 'utf8');
    const envelope = JSON.parse(text);
    assert.equal(envelope.header.format, 'smartmaktab.pc-to-phone.v2');
    assert.equal(envelope.header.cipher, 'AES-256-GCM');
    assert.equal(envelope.header.scope.userId, OWNER);
    assert.equal(envelope.header.scope.organizationId, SCHOOL);
    assert.equal(envelope.header.scope.cabinetId, 'school-teacher');
    assert.ok(envelope.header.documents >= 1);

    // The code that opens the file is on the screen, not in the file, and it really opens it.
    const code = (await run.page.locator('#smPhoneCodeValue').innerText()).trim();
    assert.match(code, /^[2-9A-KM-NP-Z]{3}-[2-9A-KM-NP-Z]{3}-[2-9A-KM-NP-Z]{3}$/);
    assert.equal(text.includes(code), false, 'the code is never written into the file');
    assert.equal(/матини телефон/.test(text), false, 'the text is not in the clear');
    const opened = await run.page.evaluate(async ([bytes, code]) => {
      const module = await import('/shared/pc-to-phone.mjs');
      const result = await module.readEnvelope(bytes, { code });
      return { ok: result.ok, reason: result.reason || null, documents: result.documents?.map(d => d.html) || [] };
    }, [text, code]);
    assert.equal(opened.ok, true, `the file opens with the code shown on screen (${opened.reason})`);
    assert.match(opened.documents[0], /матини телефон/);
    // And without it, or with a wrong one, it does not open at all.
    const wrong = await run.page.evaluate(async ([bytes]) => {
      const module = await import('/shared/pc-to-phone.mjs');
      return (await module.readEnvelope(bytes, { code: 'AAA-AAA-AAA' })).reason;
    }, [text]);
    assert.equal(wrong, 'cannot_open');
    await run.page.locator('#smPhoneCodeDone').click();
    assert.equal(await run.page.locator('#smPhoneCodeValue').count(), 0, 'the code is cleared from the screen');

    // The file is on the computer, but the document is still not in the account: the button
    // said "file saved", the document stayed "not sent", and nothing was pushed.
    assert.match(await noteText(run.page), /Файл сохранён|Файл захира шуд/i);
    const store = await localStore(run.page);
    assert.equal(store.documents[0].remoteId, null, 'a written file is not a sent document');
    assert.equal(run.fake.calls.filter(call => call.fn === 'sync_local_document_push').length, 0, 'the PC did not send anything');
    assert.equal(await run.page.locator('#smLocalSyncSend').isDisabled(), false, 'the document is still waiting to be sent by the usual route');
  } finally {
    if (run) await run.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});
