'use strict';
// Isolated Electron smoke test; uses only ephemeral keys and a tiny fixture.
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

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-electron-offline-'));
  let win, runtime;
  try {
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
    const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    win.reload();
    await reloaded;
    assert.equal(await win.webContents.executeJavaScript('localStorage.getItem("sm-offline-smoke")'), 'ok');
    assert.equal(runtime.detach(), true); runtime = null;
    assert.equal(ses.protocol.isProtocolIntercepted('https'), false);
    console.log('Electron offline HTTPS interception smoke passed');
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    if (runtime) runtime.detach();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
app.whenReady().then(run).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
setTimeout(() => { console.error('Electron smoke timed out'); app.exit(1); }, 60000).unref();
