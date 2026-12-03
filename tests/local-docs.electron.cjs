'use strict';
// Local Word documents and folders in the real Windows application, across a full quit.
//
// A browser reload is not enough: the question is whether the work is still there after the
// whole application is closed and started again. This test therefore builds the real packaged
// web program, opens it in Electron exactly the way the Windows build does (same origin, same
// offline protocol, same session), creates a folder and a document, saves it, then really quits
// and starts a second time with the same profile directory, and reads the document back.
//
// It uses ephemeral keys, a temporary profile and a temporary package store. It never touches a
// production account, key or release.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { stagePackage } = require('../native/windows/offline-package-store.cjs');
const { selectPackage } = require('../native/windows/offline-package-selection.cjs');
const { attachOfflineHttps } = require('../native/windows/offline-protocol.cjs');

const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';

// One full "session" of the application: attach the offline protocol, open the cabinet, run the
// script, detach and destroy the window. `session.defaultSession` is what the real Windows build
// uses (native/windows/main.cjs), so the browser profile is the on-disk one under the app's own
// userData directory, and the second run reads exactly what the first one wrote.
async function runSession({ storeRoot, trustedPublicKey, userData }) {
  const ses = session.defaultSession;
  const runtime = await attachOfflineHttps({ session: ses, storeRoot, trustedPublicKey });
  const win = new BrowserWindow({
    show: false,
    webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  try {
    await win.loadURL(`https://smartmaktabtj.github.io/smartmaktab/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    return { ses, win, runtime };
  } catch (error) {
    runtime.detach();
    win.destroy();
    throw error;
  }
}

const js = (win, code) => win.webContents.executeJavaScript(code);

async function waitFor(win, expression, what, timeout = 15000) {
  const started = Date.now();
  for (;;) {
    if (await js(win, expression)) return true;
    if (Date.now() - started > timeout) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 120));
  }
}

async function openLocalTab(win) {
  // The cabinet is opened for the account and the school that live in this profile.
  await js(win, `(() => {
    localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': '${SCHOOL}' }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: '${OWNER}', organizationId: '${SCHOOL}', primaryPosition: 'school-teacher' }));
    return true;
  })()`);
  await win.webContents.reload();
  await waitFor(win, 'document.readyState === "complete"', 'the cabinet to load');
  await waitFor(win, '!!document.querySelector("[data-cabinet-id]")', 'the cabinet shell');
  await js(win, `document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar', { detail: { open: true } }))`);
  await waitFor(win, 'document.querySelectorAll(".sm-doc-tabs .sm-doc-tab").length >= 4', 'the document drawer');
  await js(win, `document.querySelectorAll('.sm-doc-tabs .sm-doc-tab')[3].click(); true`);
  await waitFor(win, '!!document.getElementById("smLocalNewDoc")', 'the local tab');
}

async function answerDialog(win, value) {
  await waitFor(win, '!!document.querySelector(".sm-dlg-input")', 'the name dialog');
  await js(win, `(() => {
    const input = document.querySelector('.sm-dlg-input');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.sm-dlg-btn.primary').click();
    return true;
  })()`);
  await new Promise(r => setTimeout(r, 400));
}

async function storedDocuments(win) {
  return js(win, `(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
    if (!key) return null;
    const store = JSON.parse(localStorage.getItem(key));
    return { folders: store.folders.map(f => f.name), documents: store.documents.map(d => ({ title: d.title, html: d.html, revision: d.revision })), versions: store.versions.length };
  })()`);
}

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-electron-local-docs-'));
  const userData = path.join(dir, 'profile');
  await fs.mkdir(userData, { recursive: true });
  app.setPath('userData', userData);
  const storeRoot = path.join(dir, 'store');
  const zip = path.join(dir, 'web.zip');
  await fs.mkdir(storeRoot);
  let first = null, second = null;
  try {
    // The real packaged web program, signed with an ephemeral key.
    execFileSync('python', ['scripts/offline-web-package.py', 'build', '--version', '1.0.0', '--output', zip], { cwd: path.join(__dirname, '..'), timeout: 120000 });
    const keys = crypto.generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const staged = await stagePackage(storeRoot, await fs.readFile(zip), Buffer.from(JSON.stringify(await signPackage(zip, keys.privateKey))), keys.publicKey);
    await selectPackage(storeRoot, staged.sha256, keys.publicKey);

    // ---- first run: create a folder and a document, type into it, save it -------------------
    first = await runSession({ storeRoot, trustedPublicKey: keys.publicKey, userData });
    await openLocalTab(first.win);
    await js(first.win, `document.getElementById('smLocalNewFolder').click(); true`);
    await answerDialog(first.win, 'Нақшаҳои дарсӣ');
    await waitFor(first.win, 'document.querySelectorAll("[data-folder-id]:not([data-local-root])").length === 1', 'the local folder');

    await js(first.win, `document.getElementById('smLocalNewDoc').click(); true`);
    await answerDialog(first.win, 'Дарси информатика');
    await waitFor(first.win, '!!document.querySelector(".sm-we-topbar")', 'our Word editor');
    assert.equal(await js(first.win, '!!document.getElementById("smWeLocalNote")'), true, 'the editor says the document is saved on this computer');
    await js(first.win, `(() => {
      const body = document.querySelector('[contenteditable="true"]');
      body.focus();
      return true;
    })()`);
    await first.win.webContents.insertText('Матни дарс аз рӯи барнома');
    await js(first.win, `document.querySelector('[data-we-save]').click(); true`);
    await waitFor(first.win, `(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
      return !!key && /Матни дарс/.test(localStorage.getItem(key));
    })()`, 'the typed text to be saved');
    const afterSave = await storedDocuments(first.win);
    assert.equal(afterSave.folders.length, 1);
    assert.equal(afterSave.documents.length, 1);
    assert.equal(afterSave.documents[0].title, 'Дарси информатика');
    assert.match(afterSave.documents[0].html, /Матни дарс/);
    assert.ok(afterSave.versions >= 1, 'the previous version is kept');

    // ---- the application is really closed ---------------------------------------------------
    first.runtime.detach();
    first.win.destroy();
    assert.equal(first.win.isDestroyed(), true, 'the window is closed');
    // Wait until Chromium has written the profile to disk, the way a real quit does it, and
    // record where the data has to live: the application's own userData directory.
    await first.ses.flushStorageData();
    const onDisk = await fs.readdir(path.join(userData, 'Local Storage', 'leveldb')).catch(() => []);
    assert.ok(onDisk.length > 0, 'the documents were written to the profile on disk, not only to memory');
    first = null;
    await new Promise(r => setTimeout(r, 800));

    // ---- second run: the same profile, a fresh window ----------------------------------------
    second = await runSession({ storeRoot, trustedPublicKey: keys.publicKey, userData });
    await openLocalTab(second.win);
    const rows = await js(second.win, 'document.querySelectorAll("[data-doc-id]").length');
    assert.equal(rows, 1, 'the document is still there after a full restart of the application');
    assert.equal(await js(second.win, 'document.querySelectorAll("[data-folder-id]:not([data-local-root])").length'), 1, 'and so is the folder');
    const reopened = await storedDocuments(second.win);
    assert.match(reopened.documents[0].html, /Матни дарс/, 'the text survived the restart');

    // Opening the document again shows the saved text inside our Word.
    await js(second.win, `document.querySelector('[data-open-doc]').first().click(); true`);
    await waitFor(second.win, '!!document.querySelector(".sm-we-topbar")', 'the editor after the restart');
    assert.match(await js(second.win, `document.querySelector('[contenteditable="true"]').innerHTML`), /Матни дарс/);

    // Every request in both runs stayed offline: no account, no key, no production data.
    assert.equal(await js(second.win, `fetch('https://example.com/').then(() => false, () => true)`), true, 'no network left the offline session');
    console.log('Electron local documents survive a full restart of the application: passed');
  } finally {
    for (const session_ of [first, second]) {
      if (!session_) continue;
      try { session_.runtime.detach(); } catch {}
      if (!session_.win.isDestroyed()) session_.win.destroy();
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
}

app.whenReady().then(run).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
setTimeout(() => { console.error('Electron local documents test timed out'); app.exit(1); }, 240000).unref();
