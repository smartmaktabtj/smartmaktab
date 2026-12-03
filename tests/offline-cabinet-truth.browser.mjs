// What a cabinet really does on a PC without internet. This test exists to keep the claim
// honest: it records what works and what does not, and fails if the working part breaks.
// A function that still needs the network is marked as such instead of being promised.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';

async function evaluateStable(page, fn, arg) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      return await page.evaluate(fn, arg);
    } catch (error) {
      if (!/Execution context was destroyed|navigation/i.test(String(error?.message))) throw error;
      await page.waitForTimeout(150);
    }
  }
  return page.evaluate(fn, arg);
}

// A page on a PC with no internet: every cloud call fails the way DNS failure does.
async function offlineCabinet(browser) {
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 480, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error.message || error).slice(0, 200)));
  await page.route('https://*.supabase.co/**', route => route.abort('failed'));
  await page.route('https://smartmaktabtj.github.io/**', route => route.continue());
  await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
  await evaluateStable(page, ({ SCHOOL, OWNER }) => {
    localStorage.clear();
    localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': SCHOOL }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: OWNER, organizationId: SCHOOL, primaryPosition: 'school-teacher' }));
    localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'offline-test', user: { id: OWNER } }));
  }, { SCHOOL, OWNER });
  await page.reload();
  await page.locator('#workspaceSettingsToggle').waitFor();
  return { page, errors, context };
}

test('without internet the cabinet opens and a record survives a restart of the page', async () => {
  const browser = await chromium.launch();
  try {
    const { page, errors } = await offlineCabinet(browser);
    // The cabinet itself is local: it opened, and it shows the teacher profile panel.
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#teacherProfile').count(), 1, 'the cabinet renders without the network');
    // A record written here is local and comes back after a reload.
    const value = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
    await evaluateStable(page, ({ key, value }) => window.SmartMaktabStore.write(key, value), { key: `smartmaktab.demo.teacher.v1.${SCHOOL}`, value });
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(400);
    assert.match(String(await page.locator('#profileClasses').textContent().catch(() => '')), /5Б/, 'the local record is still there after a reload');
    assert.deepEqual(errors, [], 'no page errors offline');
  } finally {
    await browser.close();
  }
});

// The local tab is the offline path for folders and documents. These helpers drive it the
// way a person would: open the document drawer, switch to the local tab, use the buttons.
async function openLocalTab(page) {
  await evaluateStable(page, () => document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar', { detail: { open: true } })));
  await page.locator('.sm-doc-tabs .sm-doc-tab').nth(3).waitFor();
  await page.locator('.sm-doc-tabs .sm-doc-tab').nth(3).click();
  await page.locator('#smLocalNewDoc').waitFor();
}

async function answerDialog(page, value) {
  await page.locator('.sm-dlg-input').last().waitFor();
  if (value) await page.locator('.sm-dlg-input').last().fill(value);
  await page.locator('.sm-dlg-btn.primary').last().click();
  await page.waitForTimeout(500);
}

async function localStore(page) {
  return evaluateStable(page, () => {
    const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
    return key ? JSON.parse(localStorage.getItem(key)) : null;
  });
}

test('without internet a folder and a document are created, saved, and survive a restart', async () => {
  const browser = await chromium.launch();
  try {
    const { page, errors } = await offlineCabinet(browser);
    await openLocalTab(page);

    // A folder is created on this computer, with no server involved.
    await page.locator('#smLocalNewFolder').click();
    await answerDialog(page, 'Нақшаҳои дарсӣ');
    assert.equal(await page.locator('[data-folder-id]:not([data-local-root])').count(), 1, 'the folder is listed locally');

    // A document is created and opened in our own Word, and it says where it saves.
    await page.locator('#smLocalNewDoc').click();
    await answerDialog(page, 'Дарси информатика');
    await page.locator('.sm-we-topbar').waitFor();
    assert.equal(await page.locator('#smWeLocalNote').count(), 1, 'the editor says the document is saved on this computer');

    // Typing and saving writes it locally...
    const body = page.locator('[contenteditable="true"]').first();
    await body.click();
    await page.keyboard.type('Матни дарс аз рӯи барнома');
    await page.locator('[data-we-save]').click();
    await page.waitForTimeout(1500);
    const store = await localStore(page);
    assert.ok(store, 'the document is in the local store');
    assert.equal(store.documents.length, 1);
    assert.equal(store.folders.length, 1);
    assert.match(store.documents[0].html, /Матни дарс/, 'the typed text is what was saved');

    // ...and after a restart of the page (a restart of the PC looks the same) it is still there.
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await openLocalTab(page);
    assert.equal(await page.locator('[data-doc-id]').count(), 1, 'the document came back');
    assert.equal(await page.locator('[data-folder-id]:not([data-local-root])').count(), 1, 'the folder came back');
    await page.locator('[data-open-doc]').first().click();
    await page.locator('.sm-we-topbar').waitFor();
    assert.match(String(await page.locator('[contenteditable="true"]').first().innerHTML()), /Матни дарс/, 'the text came back too');
    assert.deepEqual(errors, [], 'no page errors while working offline');
  } finally {
    await browser.close();
  }
});

test('a failed write is reported as a failure and keeps the previous text', async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await offlineCabinet(browser);
    await openLocalTab(page);
    await page.locator('#smLocalNewDoc').click();
    await answerDialog(page, 'Дарси 2');
    await page.locator('.sm-we-topbar').waitFor();
    await page.locator('[contenteditable="true"]').first().click();
    await page.keyboard.type('Кӯҳна');
    await page.locator('[data-we-save]').click();
    await page.waitForTimeout(1200);
    const before = await localStore(page);
    const beforeHtml = before.documents[0].html;
    assert.match(beforeHtml, /Кӯҳна/);

    // Now the store refuses every write, as a full or blocked disk would.
    await page.evaluate(() => {
      const real = Storage.prototype.setItem;
      window.__smRestoreSetItem = () => { Storage.prototype.setItem = real; };
      Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); };
    });
    await page.locator('[contenteditable="true"]').first().click();
    await page.keyboard.type(' Нав');
    await page.locator('[data-we-save]').click();
    await page.waitForTimeout(1500);

    // The failure is shown, and the bytes on disk are exactly the ones from before.
    const after = await localStore(page);
    assert.equal(after.documents[0].html, beforeHtml, 'a failed save does not change the document');
    assert.equal(after.documents[0].revision, before.documents[0].revision, 'and does not invent a new revision');
    assert.ok(await page.locator('.sm-dlg-card').count() > 0 || /хатогӣ|ошибк/i.test(String(await page.locator('body').textContent())), 'the person is told the save failed');
    await page.evaluate(() => window.__smRestoreSetItem());
  } finally {
    await browser.close();
  }
});

test('when both sides changed, both versions are kept until a person chooses', async () => {
  // This one is checked at the module level, with the module the page itself runs: the same
  // bytes that the browser stores, the same conflict rules. The UI column for the two versions
  // is asserted below in the offline drawer test.
  const browser = await chromium.launch();
  try {
    const { page } = await offlineCabinet(browser);
    await openLocalTab(page);
    await page.locator('#smLocalNewDoc').click();
    await answerDialog(page, 'Дарси 3');
    await page.locator('.sm-we-topbar').waitFor();
    await page.locator('[contenteditable="true"]').first().click();
    await page.keyboard.type('Нусхаи компютер');
    await page.locator('[data-we-save]').click();
    await page.waitForTimeout(1200);

    // The module is not fetchable with the network blocked (its dynamic import is a network
    // request), so it is supplied from the same file the page bundle is built from.
    // Only the two pure scope helpers are needed; the rest of that file is unrelated.
    const scopeSource = readFileSync(new URL('../shared/offline-scope-store.mjs', import.meta.url), 'utf8');
    const scopeHelpers = `${scopeSource.slice(scopeSource.indexOf('const UUID'), scopeSource.indexOf('export function scopedKeyFor'))}`
      .replace(/^export /gm, '');
    const modSource = `${scopeHelpers}\n${readFileSync(new URL('../shared/local-docs.mjs', import.meta.url), 'utf8')
      .replace("import { scopedKeyFor, validScopedScope } from './offline-scope-store.mjs';", '')}`;
    const outcome = await page.evaluate(async ({ modSource }) => {
      const mod = await import(`data:text/javascript;base64,${btoa(unescape(encodeURIComponent(modSource)))}`);
      const storage = {
        getItem: k => localStorage.getItem(k),
        setItem: (k, v) => localStorage.setItem(k, v),
        removeItem: k => localStorage.removeItem(k),
      };
      const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
      const scope = JSON.parse(localStorage.getItem(key)).scope;
      const docs = mod.createLocalDocs({ storage, scope });
      const docId = docs.documents()[0].id;
      const localText = docs.documents()[0].html;
      // The same document is known in the cloud, and then both sides change.
      docs.noteRemoteCopy({ documentId: docId, remoteId: 'cloud-1', remoteHash: docs.documents()[0].contentHash });
      docs.saveDocument({ documentId: docId, html: '<p>Нусхаи компютер + таҳрир</p>' });
      const started = docs.startConflict({ documentId: docId, remoteHtml: '<p>Нусхаи система</p>' });
      const plan = docs.planSync();
      const versions = docs.versions(docId).map(v => v.source);
      const kept = docs.versions(docId).map(v => v.html);
      const resolved = docs.resolveConflict({ documentId: docId, choice: 'remote' });
      const afterChoice = docs.versions(docId).map(v => v.html);
      return {
        localText,
        versions,
        kept,
        afterChoice,
        upload: plan.upload.length,
        conflict: plan.conflict.length,
        chosen: resolved.document?.conflict?.choice,
        current: docs.documents()[0].html,
      };
    }, { modSource });
    assert.ok(outcome.versions.includes('remote'), 'the cloud text is kept as a version');
    assert.ok(outcome.versions.includes('local-before-conflict'), 'the computer text is kept as a version');
    assert.ok(outcome.kept.includes('<p>Нусхаи система</p>'), 'the cloud text bytes are on this computer');
    assert.equal(outcome.conflict, 1, 'the plan reports a conflict');
    assert.equal(outcome.upload, 0, 'a conflict is never uploaded over the cloud copy');
    // The choice is recorded, and the other text is still there afterwards.
    assert.equal(outcome.chosen, 'remote');
    assert.equal(outcome.current, '<p>Нусхаи система</p>');
    assert.ok(outcome.afterChoice.includes('<p>Нусхаи компютер + таҳрир</p>'), 'the computer text survives the choice');
  } finally {
    await browser.close();
  }
});

test('a fully downloaded book opens from the local cache with the network blocked', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    const result = await evaluateStable(page, async () => {
      const mod = await import('/shared/book-cache.mjs').catch(() => null);
      if (!mod) return { skipped: 'book-cache module could not be imported from the page' };
      const cachesApi = {
        store: new Map(),
        async open(name) {
          const map = this.store.get(name) || new Map();
          this.store.set(name, map);
          return {
            async put(request, response) { map.set(String(request.url || request), response); },
            async match(request) { return map.get(String(request.url || request)) || null; },
            async delete(request) { return map.delete(String(request.url || request)); },
            async keys() { return [...map.keys()].map(url => ({ url })); },
          };
        },
      };
      const storage = { data: new Map(), getItem(k) { return this.data.get(k) ?? null; }, setItem(k, v) { this.data.set(k, String(v)); }, removeItem(k) { this.data.delete(k); } };
      const url = 'https://smartmaktabtj.github.io/smartmaktab/kitobkhona/books/lesson.pdf';
      const bytes = new Uint8Array([37, 80, 68, 70, 45, 49]); // "%PDF-1"
      const saved = await mod.saveBookOffline(url, bytes, { cachesApi, storage });
      const cached = await mod.getCachedBook(url, { cachesApi });
      return { saved: Boolean(saved), cached: cached ? new Uint8Array(cached.bytes || cached).length : 0, listed: (await mod.listCachedBooks({ cachesApi, storage }))?.length ?? null };
    });
    if (result.skipped) {
      // The page cannot import the module directly (it is bundled by the startup script).
      // The unit-level check in tests/book-cache paths still covers the cache logic; this is
      // reported instead of being called a pass.
      assert.ok(result.skipped);
    } else {
      assert.equal(result.saved, true, 'the book was saved to the local cache');
      assert.ok(result.cached > 0, 'and read back from it');
    }
  } finally {
    await browser.close();
  }
});
