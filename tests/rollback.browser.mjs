// A real rollback: a record written by THIS build is opened by the build of the base commit,
// on the same storage. It needs the older build served from its own directory, so it runs
// only when `SM_OLD_BASE_URL` points at it (see the command below) and otherwise reports a
// skip instead of pretending the check was made.
//
//   git worktree add /tmp/old b858b17 && ln -s "$PWD/node_modules" /tmp/old/node_modules
//   (cd /tmp/old && python3 -m http.server 4181 --bind 127.0.0.1) &
//   SM_OLD_BASE_URL=http://127.0.0.1:4181 npm run test:rollback:browser
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const oldBase = process.env.SM_OLD_BASE_URL ?? '';
const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';
const teacherKey = `smartmaktab.demo.teacher.v1.${SCHOOL}`;
const VALUE = JSON.stringify({ teaching: [{ classCode: '8Г', subject: 'informatics' }], language: 'tg' });

function mockSupabase(page) {
  page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
}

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

test('a record written by this build is still read by the build of the base commit', { skip: !oldBase && 'set SM_OLD_BASE_URL to a server of the base commit to run the rollback' }, async () => {
  // 1. This build saves a record the normal way.
  const browser = await chromium.launch();
  let storage = null;
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    mockSupabase(page);
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await evaluateStable(page, ({ SCHOOL, OWNER }) => {
      localStorage.clear();
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': SCHOOL }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: OWNER, organizationId: SCHOOL, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 't', user: { id: OWNER } }));
    }, { SCHOOL, OWNER });
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await evaluateStable(page, ({ key, value }) => window.SmartMaktabStore.write(key, value), { key: teacherKey, value: VALUE });
    await page.waitForTimeout(900);
    // The scope-bound record exists and the legacy mirror carries the same bytes: that
    // mirror is what the older build reads.
    const scoped = await evaluateStable(page, () => Object.keys(localStorage).filter(key => key.startsWith('smartmaktab.v2.') && !key.includes('.lock.')));
    assert.equal(scoped.length, 1);
    assert.equal(await evaluateStable(page, key => localStorage.getItem(key), teacherKey), VALUE);
    storage = await evaluateStable(page, () => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)]))));
  } finally {
    await browser.close();
  }

  // 2. The older build runs on exactly that storage.
  const oldBrowser = await chromium.launch();
  try {
    const context = await oldBrowser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    mockSupabase(page);
    await page.goto(`${oldBase}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await evaluateStable(page, dump => {
      localStorage.clear();
      for (const [key, value] of Object.entries(JSON.parse(dump))) localStorage.setItem(key, value);
    }, storage);
    await page.reload();
    await page.waitForTimeout(1500);
    assert.equal(await evaluateStable(page, key => localStorage.getItem(key), teacherKey), VALUE, 'the older build sees the same bytes');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(500);
    assert.match(String(await page.locator('#profileClasses').textContent().catch(() => '')), /8Г/, 'and shows the record in its cabinet, not an empty one');
  } finally {
    await oldBrowser.close();
  }
});
