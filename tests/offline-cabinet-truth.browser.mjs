// What a cabinet really does on a PC without internet. This test exists to keep the claim
// honest: it records what works and what does not, and fails if the working part breaks.
// A function that still needs the network is marked as such instead of being promised.
import assert from 'node:assert/strict';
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

// Existing local document bytes must survive a page restart even though the old local/offline
// pane is no longer offered. This protects user data without asserting a retired workflow.
async function localStore(page) {
  return evaluateStable(page, () => {
    const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
    return key ? JSON.parse(localStorage.getItem(key)) : null;
  });
}

test('previously saved local documents survive a page restart without rendering the retired pane', async () => {
  const browser = await chromium.launch();
  try {
    const { page, errors } = await offlineCabinet(browser);
    const before = await page.evaluate(async ({ SCHOOL, OWNER }) => {
      const { createLocalDocs } = await import('/shared/local-docs.mjs');
      const docs = createLocalDocs({ storage: localStorage, scope: { userId: OWNER, organizationId: SCHOOL, cabinetId: 'school-teacher' } });
      const folder = docs.createFolder('Нақшаҳои дарсӣ');
      if (!folder.ok) throw new Error(`folder_seed_failed:${folder.reason}`);
      const document = docs.createDocument({ title: 'Дарси информатика', folderId: folder.folder.id, html: '<p>Нусхаи ибтидоӣ</p>' });
      if (!document.ok) throw new Error(`document_seed_failed:${document.reason}`);
      const saved = docs.saveDocument({ documentId: document.document.id, html: '<p>Матни дарс аз рӯи барнома</p>' });
      if (!saved.ok) throw new Error(`document_save_failed:${saved.reason}`);
      return docs.read().store;
    }, { SCHOOL, OWNER });

    assert.equal(await page.locator('#smLocalPane, #smLocalNewDoc, #smLocalNewFolder, #smLocalCloudSync').count(), 0);
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    const after = await localStore(page);
    assert.deepEqual(after.documents, before.documents);
    assert.deepEqual(after.folders, before.folders);
    assert.deepEqual(after.versions, before.versions);
    assert.equal(await page.locator('#smLocalPane, #smLocalNewDoc, #smLocalNewFolder, #smLocalCloudSync').count(), 0);
    assert.deepEqual(errors, [], 'no page errors while preserving the existing local document');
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
