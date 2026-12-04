'use strict';
// One run of the real Windows application for the Electron tests: the packaged web program is
// opened exactly the way native/windows/main.cjs opens it (same origin, same offline protocol),
// but in its own process, with its own userData directory and its own temporary profile.
//
// This file is loaded by the per-run scripts below (first run / second run) so that "close the
// application" really means "the process is gone", not "a window was destroyed". The second
// process then reads the profile the first one left on disk.
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';
const ROOT = path.resolve(__dirname, '..', '..');

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// The shared setup: temporary directories, the signed package and the profile path. It is the
// same list for both runs, because both runs read the same JSON file written by the test.
async function prepare(optionsFile) {
  const electron = require('electron');
  const { stagePackage } = require(path.join(ROOT, 'native/windows/offline-package-store.cjs'));
  const { selectPackage } = require(path.join(ROOT, 'native/windows/offline-package-selection.cjs'));
  const { signPackage } = require(path.join(ROOT, 'native/windows/offline-package-signature.cjs'));
  const options = readJson(optionsFile);
  await fsp.mkdir(options.userData, { recursive: true });
  electron.app.setPath('userData', options.userData);
  // The package is built and signed once, by the test, before either run starts.
  const zip = await fsp.readFile(options.zip);
  const staged = await stagePackage(options.storeRoot, zip, Buffer.from(JSON.stringify(await signPackage(options.zip, options.privateKey))), options.publicKey);
  await selectPackage(options.storeRoot, staged.sha256, options.publicKey);
  return { app: electron.app, options };
}

async function runSession({ electron, options }) {
  const { session, BrowserWindow } = electron;
  const { attachOfflineHttps } = require(path.join(ROOT, 'native/windows/offline-protocol.cjs'));
  const ses = session.defaultSession;
  const runtime = await attachOfflineHttps({ session: ses, storeRoot: options.storeRoot, trustedPublicKey: options.publicKey });
  const win = new BrowserWindow({
    show: false,
    webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  await win.loadURL(`https://smartmaktabtj.github.io/smartmaktab/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
  return { ses, win, runtime };
}

const js = (win, code) => win.webContents.executeJavaScript(code);

async function waitFor(win, expression, what, timeout = 20000) {
  const started = Date.now();
  for (;;) {
    if (await js(win, expression)) return true;
    if (Date.now() - started > timeout) throw new Error(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 120));
  }
}

// The cabinet as it looks on a PC that has an account, opened on the local documents tab.
async function openLocalTab(win, { seed = true } = {}) {
  if (seed) {
    await js(win, `(() => {
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': '${SCHOOL}' }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: '${OWNER}', organizationId: '${SCHOOL}', primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'offline-test', user: { id: '${OWNER}' } }));
      return true;
    })()`);
    await win.webContents.reload();
    await waitFor(win, 'document.readyState === "complete"', 'the cabinet to load');
  }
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
  await new Promise(resolve => setTimeout(resolve, 500));
}

// What is really in the store of this computer, read through the same API the interface uses.
async function storedDocuments(win) {
  return js(win, `(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
    if (!key) return null;
    const store = JSON.parse(localStorage.getItem(key));
    return {
      folders: store.folders.map(f => f.name),
      documents: store.documents.map(d => ({ id: d.id, title: d.title, html: d.html, revision: d.revision })),
      versions: store.versions.length,
    };
  })()`);
}

async function writeDocument(win, { title, text }) {
  await js(win, `document.getElementById('smLocalNewDoc').click(); true`);
  await answerDialog(win, title);
  await waitFor(win, '!!document.querySelector(".sm-we-topbar")', 'our Word editor');
  await js(win, `(() => { document.querySelector('[contenteditable="true"]').focus(); return true; })()`);
  await win.webContents.insertText(text);
  await js(win, `document.querySelector('[data-we-save]').click(); true`);
  await waitFor(win, `(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith('smartmaktab.offline.docs.v1.'));
    return !!key && /${text}/.test(localStorage.getItem(key));
  })()`, 'the typed text to be saved');
}

async function closeEditor(win) {
  await js(win, `(() => {
    const buttons = [...document.querySelectorAll('[data-we-close]')];
    const last = buttons[buttons.length - 1];
    if (last) last.click();
    return true;
  })()`);
  await new Promise(resolve => setTimeout(resolve, 600));
}

// The application is really closed: protocol detached, window destroyed, profile flushed to
// disk, and the process exits by itself once `app.quit()` has run.
async function quit(runtime, ses, win) {
  try { runtime.detach(); } catch {}
  if (!win.isDestroyed()) win.destroy();
  await ses.flushStorageData();
  return true;
}

module.exports = {
  ROOT, SCHOOL, OWNER, prepare, runSession, openLocalTab, answerDialog, storedDocuments,
  writeDocument, closeEditor, quit, waitFor, js,
};
