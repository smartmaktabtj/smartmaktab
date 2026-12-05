'use strict';
// Explicit experimental preview only: a fresh, in-memory Electron session has
// no account, data, preload bridge, service workers or cache from the live app.
const crypto = require('node:crypto');
const { selectPackage } = require('./offline-package-selection.cjs');
const { attachOfflineHttps } = require('./offline-protocol.cjs');
const HOME = 'https://smartmaktabtj.github.io/smartmaktab/';

async function openOfflinePreview({ BrowserWindow, session, storeRoot, trustedPublicKey, digest, preloadPath = null, offlineContext = null, onWebContents = null }) {
  // Selection and attachment both re-authenticate stored bytes. Never load a
  // renderer or touch the ordinary online session if either step fails.
  if (digest) await selectPackage(storeRoot, digest, trustedPublicKey);
  const ses = session.fromPartition(`sm-offline-preview-${crypto.randomBytes(16).toString('hex')}`, { cache: false });
  ses.setPermissionCheckHandler(() => false);
  ses.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
  const authorizedContext = offlineContext || null;
  ses.on('will-download', (event, item) => {
    if (!authorizedContext || !item) { event.preventDefault(); return; }
    const url = String(item.getURL?.() || '');
    const name = String(item.getFilename?.() || '');
    const size = Number(item.getTotalBytes?.() || 0);
    const safeLocalBlob = url.startsWith('blob:') || url.startsWith('data:');
    const safeExt = /\.(?:docx|doc|pdf|smphone\.json|json|html)$/i.test(name) && !/[\\/:*?"<>|]/.test(name);
    if (!safeLocalBlob || !safeExt || size > 25 * 1024 * 1024) {
      event.preventDefault();
      return;
    }
  });
  const runtime = await attachOfflineHttps({ session: ses, storeRoot, trustedPublicKey });
  const expiresAt = offlineContext?.personal === true ? Date.parse(offlineContext.expiresAt) : NaN;
  if (offlineContext && (offlineContext.personal !== true || !Number.isFinite(expiresAt) || Date.now() >= expiresAt)) throw new Error('Offline authorization expired or invalid');
  let win, expiryTimer = null;
  try {
    win = new BrowserWindow({
      width: 1280, height: 820, minWidth: 360, minHeight: 540,
      autoHideMenuBar: true, title: 'SmartMaktab — озмоиши офлайн',
      webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, ...(authorizedContext && preloadPath ? { preload: preloadPath } : {}) },
      title: authorizedContext ? 'SmartMaktab — режими офлайн' : 'SmartMaktab — озмоиши офлайн',
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const own = url => {
      try { const u = new URL(url); return u.protocol === 'https:' && u.host === 'smartmaktabtj.github.io' && !u.username && !u.password && (u.pathname === '/smartmaktab' || u.pathname.startsWith('/smartmaktab/')); }
      catch { return false; }
    };
    win.webContents.on('will-navigate', (event, url) => { if (!own(url)) event.preventDefault(); });
    win.webContents.on('will-redirect', (event, url) => { if (!own(url)) event.preventDefault(); });
    onWebContents?.(win.webContents, authorizedContext);
    let monotonicExpiry = authorizedContext ? performance.now() + Math.max(0, expiresAt - Date.now()) : null;
    const enforceExpiry = () => {
      if (monotonicExpiry === null || !win || win.isDestroyed()) return;
      const remaining = monotonicExpiry - performance.now();
      if (remaining <= 0) { win.close(); return; }
      expiryTimer = setTimeout(enforceExpiry, Math.min(remaining, 2147483647));
    };
    enforceExpiry();
    win.once('closed', () => { if (expiryTimer) clearTimeout(expiryTimer); try { runtime.detach(); } catch {} });
    const startUrl = authorizedContext
      ? new URL(`${authorizedContext.path}?school=${encodeURIComponent(authorizedContext.organizationId)}&lang=tg`, HOME).href
      : HOME;
    await win.loadURL(startUrl);
    return { win, version: runtime.info.version, authorized: Boolean(authorizedContext) };
  } catch (err) {
    if (win && !win.isDestroyed()) win.destroy();
    else runtime.detach();
    throw err;
  }
}
module.exports = { openOfflinePreview };
