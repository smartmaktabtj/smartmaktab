// Retired local-document UI must not erase previously saved user data during an app restart.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchPersistent } from './helpers/launch.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';

async function start(profileDir, { seed = false } = {}) {
  const context = await launchPersistent(profileDir, { viewport: { width: 1000, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(20000);
  await page.route('https://*.supabase.co/**', route => route.abort('failed'));
  await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
  if (seed) {
    await page.evaluate(async ({ SCHOOL, OWNER }) => {
      localStorage.clear();
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': SCHOOL }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: OWNER, organizationId: SCHOOL, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'offline-test', user: { id: OWNER } }));
      const { createLocalDocs } = await import('/shared/local-docs.mjs');
      const docs = createLocalDocs({ storage: localStorage, scope: { userId: OWNER, organizationId: SCHOOL, cabinetId: 'school-teacher' } });
      const folder = docs.createFolder('Нақшаҳои дарсӣ');
      if (!folder.ok) throw new Error(`folder_seed_failed:${folder.reason}`);
      const doc = docs.createDocument({ title: 'Дарси информатика', folderId: folder.folder.id, html: '<p>Матни дарс аз рӯи барнома</p>' });
      if (!doc.ok) throw new Error(`document_seed_failed:${doc.reason}`);
    }, { SCHOOL, OWNER });
  }
  await page.reload();
  await page.waitForTimeout(2500);
  return { context, page };
}

const storedDocs = page => page.evaluate(() => {
  const key = Object.keys(localStorage).find(item => item.startsWith('smartmaktab.offline.docs.v1.'));
  return key ? JSON.parse(localStorage.getItem(key)) : null;
});

test('old locally saved documents and folders survive restart without showing the retired pane', async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sm-local-docs-restart-'));
  let first = null;
  let second = null;
  try {
    first = await start(profileDir, { seed: true });
    const before = await storedDocs(first.page);
    assert.equal(before.documents.length, 1);
    assert.equal(before.folders.length, 1);
    assert.equal(await first.page.locator('#smLocalPane, #smLocalNewDoc, #smLocalNewFolder, #smLocalCloudSync').count(), 0);
    assert.equal(await first.page.getByText('Дар ин компютер', { exact: true }).count(), 0);

    await first.context.close();
    first = null;
    await new Promise(resolve => setTimeout(resolve, 500));

    second = await start(profileDir);
    const after = await storedDocs(second.page);
    assert.deepEqual(after.documents, before.documents);
    assert.deepEqual(after.folders, before.folders);
    assert.deepEqual(after.versions, before.versions);
    assert.equal(await second.page.locator('#smLocalPane, #smLocalNewDoc, #smLocalNewFolder, #smLocalCloudSync').count(), 0);
  } finally {
    if (first) await first.context.close().catch(() => {});
    if (second) await second.context.close().catch(() => {});
    await rm(profileDir, { recursive: true, force: true });
  }
});
