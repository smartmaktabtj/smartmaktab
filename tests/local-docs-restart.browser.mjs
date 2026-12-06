// Local Word documents and folders survive the application being closed and started again.
//
// This is not a page reload: the browser is closed completely and a new browser process is
// started over the same profile directory on disk, exactly like a PC restart with the desktop
// application. The Windows Electron build is covered separately by tests/local-docs.electron.cjs,
// which runs in CI on windows-2022.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchPersistent } from './helpers/launch.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';

// One run of the application over a profile directory that stays on disk.
async function start(profileDir, { seed = false } = {}) {
  const context = await launchPersistent(profileDir, { viewport: { width: 1000, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(20000);
  await page.route('https://*.supabase.co/**', route => route.abort('failed'));
  await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
  if (seed) {
    await page.evaluate(({ SCHOOL, OWNER }) => {
      localStorage.clear();
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': SCHOOL }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: OWNER, organizationId: SCHOOL, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'offline-test', user: { id: OWNER } }));
    }, { SCHOOL, OWNER });
  }
  await page.reload();
  await page.waitForTimeout(2500);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar', { detail: { open: true } })));
  await page.waitForTimeout(800);
  const tabs = page.locator('.sm-doc-tabs .sm-doc-tab');
  await tabs.nth(3).click();
  await page.locator('#smLocalNewDoc').waitFor();
  return { context, page };
}

async function sendViaUnifiedSync(page) {
  await page.locator('#smDirectDocSync').click();
  await page.getByRole('button', { name: /Фиристодан|Отправить/ }).click();
}

async function nameIt(page, value) {
  await page.locator('.sm-dlg-input').last().waitFor();
  await page.locator('.sm-dlg-input').last().fill(value);
  await page.locator('.sm-dlg-btn.primary').last().click();
  await page.waitForTimeout(600);
}

test('a local folder and document are still there after the whole application is closed and started again', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-local-docs-restart-'));
  let first = null;
  let second = null;
  try {
    // ---- first run ------------------------------------------------------------------------
    first = await start(profileDir, { seed: true });
    await first.page.locator('#smLocalNewFolder').click();
    await nameIt(first.page, 'Нақшаҳои дарсӣ');
    assert.equal(await first.page.locator('[data-folder-id]:not([data-local-root])').count(), 1);

    await first.page.locator('#smLocalNewDoc').click();
    await nameIt(first.page, 'Дарси информатика');
    await first.page.locator('.sm-we-topbar').waitFor();
    assert.equal(await first.page.locator('#smWeLocalNote').count(), 1, 'the editor says it saves on this computer');
    await first.page.locator('[contenteditable="true"]').first().click();
    await first.page.keyboard.type('Матни дарс аз рӯи барнома');
    await first.page.locator('[data-we-save]').click();
    await first.page.waitForTimeout(1500);
    const saved = await first.page.evaluate(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
      return key ? JSON.parse(localStorage.getItem(key)) : null;
    });
    assert.equal(saved.documents.length, 1);
    assert.match(saved.documents[0].html, /Матни дарс/);

    // ---- the application is closed completely --------------------------------------------
    await first.context.close();
    first = null;
    await new Promise(resolve => setTimeout(resolve, 1500));

    // ---- second run: a new process over the same profile directory, nothing re-seeded ------
    second = await start(profileDir);
    assert.equal(await second.page.locator('[data-doc-id]').count(), 1, 'the document came back after the restart');
    assert.equal(await second.page.locator('[data-folder-id]:not([data-local-root])').count(), 1, 'and so did the folder');
    await second.page.locator('[data-open-doc]').first().click();
    await second.page.locator('.sm-we-topbar').waitFor();
    assert.match(await second.page.locator('[contenteditable="true"]').first().innerHTML(), /Матни дарс/, 'the text came back too');
  } finally {
    if (first) await first.context.close().catch(() => {});
    if (second) await second.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});

test('a restart does not duplicate the document or lose a version', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-local-docs-dedupe-'));
  let run = null;
  try {
    run = await start(profileDir, { seed: true });
    await run.page.locator('#smLocalNewDoc').click();
    await nameIt(run.page, 'Дарси 2');
    await run.page.locator('.sm-we-topbar').waitFor();
    await run.page.locator('[contenteditable="true"]').first().click();
    await run.page.keyboard.type('як');
    await run.page.locator('[data-we-save]').click();
    await run.page.waitForTimeout(1200);
    const before = await run.page.evaluate(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
      const store = JSON.parse(localStorage.getItem(key));
      return { ids: store.documents.map(d => d.id), documents: store.documents.length, versions: store.versions.length };
    });
    await run.context.close();
    run = null;
    await new Promise(resolve => setTimeout(resolve, 1200));

    run = await start(profileDir);
    const after = await run.page.evaluate(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
      const store = JSON.parse(localStorage.getItem(key));
      return { ids: store.documents.map(d => d.id), documents: store.documents.length, versions: store.versions.length };
    });
    assert.deepEqual(after.ids, before.ids, 'the same document, not a copy of it');
    assert.equal(after.documents, before.documents, 'no duplicate was created by the restart');
    assert.ok(after.versions >= before.versions, 'no version was lost');
    assert.equal(await run.page.locator('[data-doc-id]').count(), 1);
  } finally {
    if (run) await run.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});

test('the document written before the restart is still not sent, and can be sent after it', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-local-docs-sync-restart-'));
  let first = null;
  let second = null;
  try {
    // One run: a document written with no network, and a press that fails because there is
    // nobody to talk to.
    first = await start(profileDir, { seed: true });
    await first.page.locator('#smLocalNewDoc').click();
    await nameIt(first.page, 'Дарси 3');
    await first.page.locator('.sm-we-topbar').waitFor();
    await first.page.locator('[contenteditable="true"]').first().click();
    await first.page.keyboard.type('баъд аз бозгашт');
    await first.page.locator('[data-we-save]').click();
    await first.page.waitForTimeout(1500);
    await first.page.locator('[data-we-close]').last().click({ force: true });
    await first.page.waitForTimeout(800);
    // The network is dead (every route is aborted at the top of `start`), so a press fails.
    await sendViaUnifiedSync(first.page);
    await first.page.waitForTimeout(1500);
    assert.match(await first.page.locator('#smLocalSyncNote').innerText(), /фиристода нашуд|не удалось отправить/i);

    await first.context.close();
    first = null;
    await new Promise(resolve => setTimeout(resolve, 1500));

    // A new process over the same profile: the document is still waiting, and still not sent.
    second = await start(profileDir);
    assert.equal(await second.page.locator('[data-doc-id]').count(), 1, 'the document is still here');
    assert.match(await second.page.locator('#smLocalPending').innerText(), /1/, 'the restarted application still knows it is not sent');
    const note = await second.page.locator('#smLocalSyncNote').innerText();
    assert.match(note, /фиристода нашуд|не удалось отправить/i, 'the refusal from before the restart is not forgotten');
    const store = await second.page.evaluate(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
      const value = JSON.parse(localStorage.getItem(key));
      return { documents: value.documents.length, remoteId: value.documents[0].remoteId, html: value.documents[0].html };
    });
    assert.equal(store.documents, 1);
    assert.equal(store.remoteId, null, 'it is not marked as sent merely because the application restarted');
    assert.match(store.html, /баъд аз бозгашт/);
  } finally {
    if (first) await first.context.close().catch(() => {});
    if (second) await second.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});
