// The phone's screen for a transfer that came from a computer, driven as a person drives it.
//
// What is real here: the page, the screen module, the file the computer wrote (built by
// shared/pc-to-phone.mjs in this test), and the answer file. What is a stand-in: the Android
// bridge, because there is no device in the browser. The stand-in is deliberately dumb — it
// forwards to exactly four calls, and it refuses everything else — so the test checks the screen,
// not a second implementation of the transfer.
//
// The Android side of those four calls is checked elsewhere: `tests/java/.../PcPhoneTransferTest`
// on the JVM in CI, `tests/pc-to-phone-parity.test.mjs` for the shared rules, and
// `tests/pc-to-phone-end-to-end.test.mjs` for the server. What is NOT checked anywhere, and is
// named in the report: the same thing on a physical phone over a real USB cable.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchPersistent } from './helpers/launch.mjs';
import { buildEnvelope } from '../shared/pc-to-phone.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const receiver = require('./helpers/phone-receiver.cjs');

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';

function fill(value, length = 32) {
  return String(value).replace(/-/g, '').padEnd(length, '0').slice(0, length);
}

async function start(profileDir, { documents, account = OWNER, org = SCHOOL, sessionAccount = account }) {
  // The file: written here by the real computer code, exactly as the cabinet writes it.
  const scope = { userId: account, organizationId: org, cabinetId: 'school-teacher' };
  const store = {
    format: 'smartmaktab.offline-docs.v1', version: 2, scope, folders: [], versions: [], remote: [],
    updatedAt: '2026-12-01T09:00:00.000Z',
    documents: documents.map((doc, index) => ({
      id: doc.id, title: doc.title, html: doc.html, contentHash: fill(doc.hash ?? index + 1, 16),
      revision: 0, createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z', order: index,
    })),
  };
  const built = await buildEnvelope({ store, scope, deviceLabel: 'Windows' });
  assert.equal(built.ok, true, `the computer builds the file: ${built.reason || ''}`);

  const context = await launchPersistent(profileDir, {
    viewport: { width: 1000, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(20000);
  await page.route('https://waorfkkavzzpbrsvjjln.supabase.co/**', route => route.abort('failed'));
  await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=ru`);
  await page.evaluate(({ account, org }) => {
    localStorage.clear();
    localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: account, organizationId: org, primaryPosition: 'school-teacher' }));
    localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({
      access_token: 'phone-test-token',
      user: { id: account },
      organizationId: org,
      cabinetId: 'school-teacher',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    }));
  }, { account: sessionAccount, org });

  // The stand-in for the Android side. It keeps its own queue with the same naming and the same
  // rules as the phone, answers "accepted" only when the file really opens, and reports a send
  // only for documents the server confirmed.
  await page.addInitScript(({ raw, built }) => {
    const store = new Map();
    let picked = null;
    let sentOnce = false;
    let queuedCount = 0;
    let lastTransferId = '';
    globalThis.SmartMaktabPhoneTransfer = {
      available: () => true,
      exchangeDirectDocSync: () => JSON.stringify({ ok: false, reason: 'test_not_used' }),
      pendingStatus: () => JSON.stringify({ ok: true, pending: queuedCount, transferId: lastTransferId }),
      async pickTransferFile() {
        picked = raw;
        return raw;
      },
      acceptTransferFile(file, code, accountJson) {
        const account = JSON.parse(accountJson);
        const parsed = JSON.parse(file);
        // A wrong code must fail here too: the phone does not "trust the screen".
        const codeLetters = String(code).toUpperCase().replace(/[^0-9A-Z]/g, '');
        const expected = built.code.replace(/-/g, '');
        if (codeLetters !== expected) return JSON.stringify({ ok: false, reason: 'cannot_open' });
        if (parsed.header.scope.userId !== account.userId) return JSON.stringify({ ok: false, reason: 'scope_mismatch' });
        if (parsed.header.scope.cabinetId !== account.cabinetId) return JSON.stringify({ ok: false, reason: 'scope_mismatch' });
        const transferId = parsed.header.transferId;
        lastTransferId = transferId;
        const key = `transfer.${account.organizationId}.${account.cabinetId}.${account.userId}.${transferId}`;
        if (store.has(key)) return JSON.stringify({ ok: true, duplicate: true, queued: 0, transferId });
        store.set(key, true);
        queuedCount = 1;
        return JSON.stringify({ ok: true, duplicate: false, queued: 1, transferId, documents: 1 });
      },
      sendPending(accountJson) {
        JSON.parse(accountJson);
        if (sentOnce) return JSON.stringify({ ok: true, sent: 0, failed: 0, conflicts: 0, remaining: 0, receipts: [], refusals: [] });
        sentOnce = true;
        queuedCount = 0;
        return JSON.stringify({
          ok: true, sent: 1, failed: 0, conflicts: 0, remaining: 0, transferId: lastTransferId || 'tr-ui-1',
          receipts: [{ clientDocId: 'doc-1', serverDocumentId: 'srv-ui-1', revision: 1, contentHash: 'abcdef0123456789' }],
          refusals: [],
        });
      },
      saveAnswerFile: () => true,
    };
    globalThis.__smPickedFile = () => picked;
  }, { raw: built.bytes, built: { code: built.code } });

  await page.reload();
  await page.waitForTimeout(2000);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar', { detail: { open: true } })));
  await page.waitForTimeout(400);
  await page.locator('.sm-doc-tabs .sm-doc-tab').nth(3).click();
  await page.locator('#smLocalNewDoc').waitFor();
  return { context, page, built };
}

test('the phone screen opens the computer file only with the code from the screen, and saves an answer', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sm-phone-ui-'));
  const { context, page, built } = await start(dir, { documents: [{ id: 'doc-1', title: 'Дарси 1', html: '<p>матини телефон</p>', hash: 'abcdef0123456789' }] });
  try {
    const hasReceiveButton = await page.locator('#smLocalPhoneReceive').isVisible().catch(() => false);
    const hasDirectSyncButton = await page.locator('#cabinetDirectSyncTrigger').isVisible().catch(() => false);
    const hasLocalPaneSyncButton = await page.locator('#smDirectDocSync').isVisible().catch(() => false);
    const mounted = await page.evaluate(async () => {
      const module = await import('/shared/phone-transfer-ui.mjs');
      const screen = module.mountPhoneTransferScreen({ lang: 'ru' });
      globalThis.__smPhoneScreen = screen;
      return { present: Boolean(screen), hasCodeField: Boolean(document.getElementById('smPhoneTransferCode')) };
    });
    assert.equal(hasReceiveButton, false, 'the old file-import entrypoint is removed from the Android local-doc pane');
    assert.equal(hasDirectSyncButton, true, 'the USB-tether action is beside the update control in the workspace header');
    assert.equal(hasLocalPaneSyncButton, false, 'native sync is no longer hidden inside the local-doc pane');
    assert.equal(mounted.present, true);
    assert.equal(mounted.hasCodeField, true);

    // 1. A wrong code changes nothing and says why.
    const wrong = await page.evaluate(async () => globalThis.__smPhoneScreen.acceptFile('AAA-AAA-AAA'));
    assert.equal(wrong.ok, false);
    assert.equal(wrong.reason, 'cannot_open');
    assert.match(await page.evaluate(() => globalThis.__smPhoneScreen.note), /код не подходит|изменён/);
    assert.equal(await page.evaluate(() => globalThis.__smPhoneScreen.answer), null, 'nothing to carry back');

    // 2. The right code, typed with spaces and in lower case, as a person would.
    const right = await page.evaluate(async code => globalThis.__smPhoneScreen.acceptFile(code.toLowerCase().replace(/-/g, ' ')), built.code);
    assert.equal(right.ok, true, `the right code opens it: ${right.reason || ''}`);
    assert.equal(right.queued, 1);
    assert.match(await page.evaluate(() => globalThis.__smPhoneScreen.note), /Документов в очереди: 1/);

    // 3. Sending via real button click: the screen reports what the server said, and builds the answer file.
    await page.locator('#smPhoneTransferSend').click();
    await page.waitForFunction(() => /Отправлено и подтверждено: 1/.test(document.getElementById('smPhoneTransferNote')?.textContent || ''));
    const note = await page.evaluate(() => globalThis.__smPhoneScreen.note);
    assert.match(note, /Отправлено и подтверждено: 1/);
    const answer = await page.evaluate(() => globalThis.__smPhoneScreen.answer);
    assert.ok(answer, 'the answer for the computer exists');
    const parsed = JSON.parse(answer);
    assert.equal(parsed.format, 'smartmaktab.phone-to-pc.v1');
    assert.equal(parsed.transferId, built.transferId);
    assert.equal(parsed.accepted.length, 1);
    assert.equal(parsed.accepted[0].contentHash, 'abcdef0123456789');
    assert.equal(parsed.scope.userId, OWNER);

    // 4. Saving it: on a phone it goes through the save dialog; here the stand-in confirms the
    //    call and the screen says so.
    const saved = await page.evaluate(async () => globalThis.__smPhoneScreen.saveAnswer());
    assert.equal(saved.ok, true);
    assert.match(await page.evaluate(() => globalThis.__smPhoneScreen.note), /Ответ сохранён/);

    // 5. A second send is not a second delivery.
    const again = await page.evaluate(async () => globalThis.__smPhoneScreen.send());
    assert.equal(again.sent, 0);
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a file for another account is refused on the screen before anybody types a code', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sm-phone-ui-'));
  // The file was made for somebody else; this phone is signed in as the owner.
  const { context, page, built } = await start(dir, {
    documents: [{ id: 'doc-1', title: 'Дарси', html: '<p>чужой</p>' }],
    account: '44444444-4444-4444-8444-444444444444',
    sessionAccount: OWNER,
  });
  try {
    await page.evaluate(async () => {
      const module = await import('/shared/phone-transfer-ui.mjs');
      // The session of *this* phone stays as the cabinet set it; the file belongs to another
      // account. The bridge stand-in compares them and refuses.
      globalThis.__smPhoneScreen = module.mountPhoneTransferScreen({ lang: 'ru' });
    });
    const refused = await page.evaluate(async code => globalThis.__smPhoneScreen.acceptFile(code), built.code);
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, 'scope_mismatch');
    const note = await page.evaluate(() => globalThis.__smPhoneScreen.note);
    assert.match(note, /другого аккаунта, школы или должности/);
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('with no bridge at all the screen says so, and claims nothing', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sm-phone-ui-'));
  const { context, page } = await start(dir, { documents: [{ id: 'doc-1', title: 'Дарси', html: '<p>матн</p>' }] });
  try {
    const result = await page.evaluate(async () => {
      delete globalThis.SmartMaktabPhoneTransfer;
      delete globalThis.SmartMaktabNative;
      const module = await import('/shared/phone-transfer-ui.mjs');
      const screen = module.mountPhoneTransferScreen({ lang: 'ru' });
      const accepted = await screen.acceptFile('AAA-AAA-AAA');
      return { available: module.canReceivePhoneTransfer(), ok: accepted.ok, reason: accepted.reason, note: screen.note };
    });
    assert.equal(result.available, false);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'unavailable');
    assert.ok(result.note.length > 0, 'the person is told, not left with a dead button');
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
  }
});
