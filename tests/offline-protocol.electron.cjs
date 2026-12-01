'use strict';
// Isolated Electron smoke test; uses ephemeral keys and no production accounts.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { stagePackage } = require('../native/windows/offline-package-store.cjs');
const { selectPackage } = require('../native/windows/offline-package-selection.cjs');
const { attachOfflineHttps } = require('../native/windows/offline-protocol.cjs');
const { openOfflinePreview } = require('../native/windows/offline-preview.cjs');

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-electron-offline-'));
  let win, runtime, server;
  let httpRequests = 0, socketRequests = 0;
  try {
    server = http.createServer((req, res) => { httpRequests++; res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/plain' }); res.end('online'); });
    server.on('upgrade', (req, socket) => { socketRequests++; socket.destroy(); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const root = path.join(dir, 'store'), zip = path.join(dir, 'web.zip');
    await fs.mkdir(root);
    const py = `
import zipfile,json,hashlib,sys
body=b'<html><body><h1 id="offline">Offline verified</h1><script>localStorage.setItem("sm-offline-smoke","ok")</script></body></html>'
m={'format':'smartmaktab-web-prototype-v1','version':'1.0.0','revision':'0'*40,'files':[{'path':'index.html','size':len(body),'sha256':hashlib.sha256(body).hexdigest()}]}
with zipfile.ZipFile(sys.argv[1],'w') as z: z.writestr('manifest.json',json.dumps(m));z.writestr('web/index.html',body)
`;
    execFileSync('python', ['-c', py, zip]);
    const keys = crypto.generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const staged = await stagePackage(root, await fs.readFile(zip), Buffer.from(JSON.stringify(await signPackage(zip, keys.privateKey))), keys.publicKey);
    await selectPackage(root, staged.sha256, keys.publicKey);
    const ses = session.fromPartition('sm-offline-smoke');
    runtime = await attachOfflineHttps({ session: ses, storeRoot: root, trustedPublicKey: keys.publicKey });
    win = new BrowserWindow({ show: false, webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false } });
    await win.loadURL('https://smartmaktabtj.github.io/smartmaktab/');
    assert.equal(await win.webContents.executeJavaScript('document.querySelector("#offline").textContent'), 'Offline verified');
    assert.equal(await win.webContents.executeJavaScript('location.origin'), 'https://smartmaktabtj.github.io');
    assert.equal(await win.webContents.executeJavaScript('localStorage.getItem("sm-offline-smoke")'), 'ok');
    const blocked = await win.webContents.executeJavaScript("fetch('https://example.com/').then(() => false, () => true)");
    assert.equal(blocked, true);
    const httpBlocked = await win.webContents.executeJavaScript(`fetch('http://127.0.0.1:${port}/').then(() => false, () => true)`);
    assert.equal(httpBlocked, true);
    await win.webContents.executeJavaScript(`new Promise(resolve => {
      const ws = new WebSocket('ws://127.0.0.1:${port}/');
      ws.onerror = () => resolve(true);
      setTimeout(() => { ws.close(); resolve(true); }, 2000);
    })`);
    assert.equal(httpRequests, 0, 'HTTP request left offline session');
    assert.equal(socketRequests, 0, 'WebSocket request left offline session');
    const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    win.reload();
    await reloaded;
    assert.equal(await win.webContents.executeJavaScript('localStorage.getItem("sm-offline-smoke")'), 'ok');
    assert.equal(runtime.detach(), true); runtime = null;
    assert.equal(ses.protocol.isProtocolIntercepted('https'), false);
    const restored = await win.webContents.executeJavaScript(`fetch('http://127.0.0.1:${port}/').then(r => r.text())`);
    assert.equal(restored, 'online');
    assert.equal(httpRequests, 1, 'HTTP network was not restored');

    // Test actual packaged SmartMaktab on the same origin and same isolated
    // session. This does not emulate a user login or a physical USB transfer.
    const actualRoot = path.join(dir, 'actual-store'), actualZip = path.join(dir, 'actual.zip');
    await fs.mkdir(actualRoot);
    execFileSync('python', ['scripts/offline-web-package.py', 'build', '--version', '1.0.0', '--output', actualZip], { cwd: path.join(__dirname, '..'), timeout: 60000 });
    const actualStaged = await stagePackage(actualRoot, await fs.readFile(actualZip), Buffer.from(JSON.stringify(await signPackage(actualZip, keys.privateKey))), keys.publicKey);
    // Exercise the same preview entry point used by the Windows import UI.
    const preview = await openOfflinePreview({ BrowserWindow, session, storeRoot: actualRoot, trustedPublicKey: keys.publicKey, digest: actualStaged.sha256 });
    try {
      assert.equal(preview.version, '1.0.0');
      assert.equal(await preview.win.webContents.executeJavaScript('!!document.querySelector("#loginForm")'), true);
      assert.equal(await preview.win.webContents.executeJavaScript('typeof SmartMaktabWindows'), 'undefined');
      assert.equal(await preview.win.webContents.executeJavaScript('localStorage.getItem("sm-offline-smoke")'), null);
      assert.equal(await preview.win.webContents.executeJavaScript(`fetch('http://127.0.0.1:${port}/').then(() => false, () => true)`), true);
      assert.equal(httpRequests, 1, 'preview leaked HTTP request');
    } finally { preview.win.destroy(); }
    const reopened = await openOfflinePreview({ BrowserWindow, session, storeRoot: actualRoot, trustedPublicKey: keys.publicKey });
    try { assert.equal(await reopened.win.webContents.executeJavaScript('!!document.querySelector("#loginForm")'), true); }
    finally { reopened.win.destroy(); }
    await selectPackage(actualRoot, actualStaged.sha256, keys.publicKey);
    runtime = await attachOfflineHttps({ session: ses, storeRoot: actualRoot, trustedPublicKey: keys.publicKey });
    await win.loadURL('https://smartmaktabtj.github.io/smartmaktab/?lang=tg');
    assert.equal(await win.webContents.executeJavaScript('location.origin'), 'https://smartmaktabtj.github.io');
    assert.equal(await win.webContents.executeJavaScript('localStorage.getItem("sm-offline-smoke")'), 'ok');
    assert.equal(await win.webContents.executeJavaScript('!!document.querySelector("#loginForm")'), true);
    const registered = await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('#goToRegister').click();
      for (let i = 0; i < 100; i++) {
        if (document.querySelector('#startupShell')?.dataset.screen === '1' && document.querySelector('#primaryChoices input[value="school-teacher"]')) return true;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return false;
    })()`);
    assert.equal(registered, true, 'real startup script did not open registration');
    const cabinet = await win.webContents.executeJavaScript(`(async () => {
      const response = await fetch('./cabinets/school/director.html');
      return { status: response.status, hasWorkspace: (await response.text()).includes('workspaceSchool') };
    })()`);
    assert.deepEqual(cabinet, { status: 200, hasWorkspace: true });
    assert.equal(await win.webContents.executeJavaScript("fetch('https://example.com/').then(() => false, () => true)"), true);
    assert.equal(runtime.detach(), true); runtime = null;
    console.log('Electron actual SmartMaktab package smoke passed');
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    if (runtime) runtime.detach();
    if (server) await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}
app.whenReady().then(run).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
setTimeout(() => { console.error('Electron smoke timed out'); app.exit(1); }, 180000).unref();
