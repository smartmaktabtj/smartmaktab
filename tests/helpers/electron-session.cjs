'use strict';
// One run of the real Windows application for the Electron tests. The app used to open a
// verified offline package; that package was removed on 2026-12-13 (the product now relies on
// the browser cache, see docs/cache-instead-of-offline-package.md). Each run therefore opens a
// web address in its own process, with its own userData directory — and "closed the app" really
// means the process is gone. The address is a local server started by the test, so nothing here
// depends on the internet.
//
// The point of these tests is the user's data, not the transport: what matters is that a
// document written in the first process is still there in the second one, read from the profile
// on disk.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';
const ROOT = path.resolve(__dirname, '..', '..');


const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// The shared setup: the profile path, from the JSON file the test wrote for both runs.
async function prepare(optionsFile) {
  const electron = require('electron');
  const options = readJson(optionsFile);
  await fsp.mkdir(options.userData, { recursive: true });
  electron.app.setPath('userData', options.userData);
  return { app: electron.app, options };
}

// The cloud is not the subject of this test, and the network in CI may be closed: every cloud
// request fails fast, exactly like a PC without internet. The page itself comes over the real
// HTTPS connection to the live site.
function blockCloud(ses) {
  const blocked = ['https://*.supabase.co/**'];
  ses.webRequest.onBeforeRequest({ urls: blocked }, (_details, callback) => callback({ cancel: true }));
}

async function runSession({ electron, options }) {
  const { session, BrowserWindow } = electron;
  const ses = session.defaultSession;
  blockCloud(ses);
  const win = new BrowserWindow({
    show: false,
    webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (typeof options.baseUrl !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(options.baseUrl)) throw new Error('the test must pass a local baseUrl');
  await win.loadURL(`${options.baseUrl}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
  return { ses, win };
}

const js = (win, code) => win.webContents.executeJavaScript(code);

async function waitFor(win, expression, what, timeout = 30000) {
  const started = Date.now();
  for (;;) {
    if (await js(win, expression)) return true;
    if (Date.now() - started > timeout) throw new Error(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 150));
  }
}

// Open the current cloud cabinet UI and, on the first process only, seed a pre-existing local
// document through the storage service. The local pane was retired; this test guards the data,
// not a UI entry point that no longer exists.
async function openCabinet(win, { seed = false } = {}) {
  if (seed) {
    const { pathToFileURL } = require('node:url');
    const { createLocalDocs, localDocsKey } = await import(pathToFileURL(path.join(ROOT, 'shared/local-docs.mjs')).href);
    const values = new Map();
    const storage = {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key),
    };
    const scope = { userId: OWNER, organizationId: SCHOOL, cabinetId: 'school-teacher' };
    const docs = createLocalDocs({ storage, scope });
    const folder = docs.createFolder('Нақшаҳои дарсӣ');
    if (!folder.ok) throw new Error(`folder_seed_failed:${folder.reason}`);
    const document = docs.createDocument({ title: 'Дарси информатика', folderId: folder.folder.id, html: '<p>Нусхаи ибтидоӣ</p>' });
    if (!document.ok) throw new Error(`document_seed_failed:${document.reason}`);
    const saved = docs.saveDocument({ documentId: document.document.id, html: '<p>Матни дарс аз рӯи барнома</p>' });
    if (!saved.ok) throw new Error(`document_save_failed:${saved.reason}`);
    const key = localDocsKey(scope);
    await js(win, `(() => {
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': '${SCHOOL}' }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: '${OWNER}', organizationId: '${SCHOOL}', primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'offline-test', user: { id: '${OWNER}' } }));
      localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(values.get(key))});
      return true;
    })()`);
    await win.webContents.reload();
    await waitFor(win, 'document.readyState === "complete"', 'the cabinet to load');
  }
  await waitFor(win, '!!document.querySelector("[data-cabinet-id]")', 'the cabinet shell');
  await js(win, `document.dispatchEvent(new CustomEvent('sm:toggle-doc-sidebar', { detail: { open: true } }))`);
  await waitFor(win, 'document.querySelectorAll(".sm-doc-tabs .sm-doc-tab").length === 3', 'the cloud document drawer');
  const retiredPane = await js(win, `!!document.querySelector('#smLocalPane, #smLocalNewDoc, #smLocalNewFolder, #smLocalCloudSync')`);
  if (retiredPane) throw new Error('a retired local/offline document pane was rendered');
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

// The application is really closed: window destroyed, profile flushed to disk, and the process
// exits by itself once `app.quit()` has run.
async function quit(_runtime, ses, win) {
  if (!win.isDestroyed()) win.destroy();
  await ses.flushStorageData();
  return true;
}

module.exports = {
  ROOT, SCHOOL, OWNER, prepare, runSession, openCabinet, storedDocuments,
  quit, waitFor, js,
};
