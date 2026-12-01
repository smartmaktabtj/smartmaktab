'use strict';
// Explicit experimental preview only: a fresh, in-memory Electron session has
// no account, data, preload bridge, service workers or cache from the live app.
const crypto = require('node:crypto');
const { selectPackage } = require('./offline-package-selection.cjs');
const { attachOfflineHttps } = require('./offline-protocol.cjs');
const HOME = 'https://smartmaktabtj.github.io/smartmaktab/';

async function openOfflinePreview({ BrowserWindow, session, storeRoot, trustedPublicKey, digest }) {
  // Selection and attachment both re-authenticate stored bytes. Never load a
  // renderer or touch the ordinary online session if either step fails.
  if (digest) await selectPackage(storeRoot, digest, trustedPublicKey);
  const ses = session.fromPartition(`sm-offline-preview-${crypto.randomBytes(16).toString('hex')}`, { cache: false });
  ses.setPermissionCheckHandler(() => false);
  ses.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
  ses.on('will-download', event => event.preventDefault());
  const runtime = await attachOfflineHttps({ session: ses, storeRoot, trustedPublicKey });
  let win;
  try {
    win = new BrowserWindow({
      width: 1280, height: 820, minWidth: 360, minHeight: 540,
      autoHideMenuBar: true, title: 'SmartMaktab — озмоиши офлайн',
      webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const own = url => {
      try { const u = new URL(url); return u.protocol === 'https:' && u.host === 'smartmaktabtj.github.io' && !u.username && !u.password && (u.pathname === '/smartmaktab' || u.pathname.startsWith('/smartmaktab/')); }
      catch { return false; }
    };
    win.webContents.on('will-navigate', (event, url) => { if (!own(url)) event.preventDefault(); });
    win.webContents.on('will-redirect', (event, url) => { if (!own(url)) event.preventDefault(); });
    win.once('closed', () => { try { runtime.detach(); } catch {} });
    await win.loadURL(HOME);
    return { win, version: runtime.info.version };
  } catch (err) {
    if (win && !win.isDestroyed()) win.destroy();
    else runtime.detach();
    throw err;
  }
}
module.exports = { openOfflinePreview };
