'use strict';
const { app, BrowserWindow, session, shell, dialog, ipcMain, safeStorage } = require('electron');
const fsSync = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const { createOfflineImportController } = require('./offline-import.cjs');
const { openOfflinePreview } = require('./offline-preview.cjs');
const { packagePublicKey: offlinePublicKey, grantPublicKey: offlineGrantPublicKey } = require('./offline-trust.cjs');
const { createOfflinePairingController } = require('./offline-pairing.cjs');
const { discoverMountedDriveRoots } = require('./offline-usb-discovery.cjs');
const { createOfflineUsbWatcher } = require('./offline-usb-watch.cjs');
const { createDirectDocSyncServer, listPrivateIpv4 } = require('./direct-doc-sync-server.cjs');
const { selectAsset, downloadAsset, exportPair } = require('./release-download.cjs');
const { stagePackage } = require('./offline-package-store.cjs');
const { selectPackage } = require('./offline-package-selection.cjs');
const os = require('node:os');

const LIVE_HOST = 'smartmaktabtj.github.io';
const LIVE_ORIGIN = `https://${LIVE_HOST}`;
const LIVE_HOME = `${LIVE_ORIGIN}/smartmaktab/`;

function logStartupError(label, err) {
  try {
    const dir = app.getPath('userData');
    fsSync.mkdirSync(dir, { recursive: true });
    const text = `[${new Date().toISOString()}] ${label}: ${err?.stack || err?.message || String(err)}\n`;
    fsSync.appendFileSync(path.join(dir, 'startup-error.log'), text, 'utf8');
  } catch {}
}

process.on('uncaughtException', err => {
  logStartupError('uncaughtException', err);
  if (app.isReady()) {
    try { dialog.showErrorBox('SmartMaktab — Хатои оғоз', String(err?.message || err)); } catch {}
  }
});
process.on('unhandledRejection', reason => {
  logStartupError('unhandledRejection', reason);
});

const own = url => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:'
      && u.hostname === LIVE_HOST
      && !u.port
      && !u.username
      && !u.password
      && (u.pathname === '/smartmaktab' || u.pathname.startsWith('/smartmaktab/'));
  } catch {
    return false;
  }
};

const ownOrigin = url => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === LIVE_HOST && !u.port && !u.username && !u.password;
  } catch {
    return false;
  }
};

const external = url => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (
      (u.hostname === 'raw.githubusercontent.com' && u.pathname.startsWith('/sharipovip/books/'))
      || (u.hostname === 'github.com' && u.pathname.startsWith('/smartmaktabtj/smartmaktab/releases'))
      || u.hostname === 'objects.githubusercontent.com'
    );
  } catch {
    return false;
  }
};

function fetchGithubReleasesJson() {
  return new Promise((resolve, reject) => {
    const req = https.get(
      'https://api.github.com/repos/smartmaktabtj/smartmaktab/releases?per_page=10',
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'SmartMaktab-Windows-App',
        },
        timeout: 10000,
      },
      res => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', chunk => {
          total += chunk.length;
          if (total > 512 * 1024) {
            req.destroy(new Error('response too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

let mainWindow = null;
let authorizedOfflineWindow = null;
let offlineImport = null;
let offlinePairing = null;
let offlineUsbWatch = null;
let directDocSyncServer = null;
let directDocSyncOwner = null;
const directDocSyncRequests = new Map();
let applyOnlineSessionPermissions = () => {};
const offlinePreviewContents = new Set();
const offlinePreviewContexts = new WeakMap();
async function stopDirectDocSync({ drain = false } = {}) {
  const current = directDocSyncServer;
  directDocSyncServer = null;
  directDocSyncOwner = null;
  if (!drain) {
    for (const [requestId, pending] of directDocSyncRequests) {
      clearTimeout(pending.timer);
      directDocSyncRequests.delete(requestId);
      pending.reject(new Error('sync_stopped'));
    }
  }
  if (current) await current.stop({ drain }).catch(() => {});
}
const offlineStoreRoot = () => path.join(app.getPath('userData'), 'offline-web-packages');
const offlinePairingRoot = () => path.join(app.getPath('userData'), 'offline-private');
const offlineUsbWatchFile = () => path.join(app.getPath('userData'), 'offline-usb-watch.json');
const launchOfflinePreview = async digest => {
  const offlineContext = await offlinePairing?.context().catch(() => null);
  const authorized = offlineContext?.personal === true;
  if (authorized && authorizedOfflineWindow && !authorizedOfflineWindow.isDestroyed()) {
    if (authorizedOfflineWindow.isMinimized()) authorizedOfflineWindow.restore();
    authorizedOfflineWindow.focus();
    return { win: authorizedOfflineWindow, authorized: true };
  }
  if (authorized && mainWindow && !mainWindow.isDestroyed()) {
    const prev = mainWindow;
    mainWindow = null;
    prev.destroy();
  }
  const opened = await openOfflinePreview({ BrowserWindow, session, storeRoot: offlineStoreRoot(), trustedPublicKey: offlinePublicKey, digest,
    offlineContext, preloadPath: path.join(__dirname, 'offline-preload.cjs'),
    targetSession: authorized ? session.defaultSession : null,
    onWebContents: (contents, context) => { offlinePreviewContents.add(contents); if (context) offlinePreviewContexts.set(contents, context); contents.once('destroyed', () => offlinePreviewContents.delete(contents)); } });
  if (authorized && opened?.win) {
    authorizedOfflineWindow = opened.win;
    opened.win.once('closed', () => {
      if (authorizedOfflineWindow === opened.win) authorizedOfflineWindow = null;
      try { applyOnlineSessionPermissions(session.defaultSession); } catch {}
    });
  }
  return opened;
};

function create() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 360,
    minHeight: 540,
    autoHideMenuBar: true,
    backgroundColor: '#102821',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  mainWindow = win;
  try {
    win.setContentProtection(true);
  } catch {}
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (external(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!own(url)) {
      event.preventDefault();
      if (external(url)) void shell.openExternal(url);
    }
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!own(url)) event.preventDefault();
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDesc, validatedURL, isMainFrame) => {
    logStartupError('did-fail-load', `${errorCode} ${errorDesc} (${validatedURL})`);
    if (!isMainFrame || errorCode === -3 || win.isDestroyed()) return;
    const showLoadError = async () => {
      if (win.isDestroyed()) return;
      const importState = await offlineImport?.status().catch(() => ({ available: false }));
      const importAvailable = importState?.available === true;
      const pairingState = await offlinePairing?.status().catch(() => ({ configured: false, selectedPackage: false }));
      const usbWatchState = await offlineUsbWatch?.status().catch(() => ({ enabled: false }));
      const actions = [{ id: 'retry', title: 'Боз кӯшиш кардан' }];
      if (importAvailable) actions.push({ id: 'stage', title: 'Қабули бастаи ZIP ва имзо' });
      if (pairingState?.configured) actions.push({ id: 'request', title: 'Сохтани дархости ин компютер' });
      if (pairingState?.configured) actions.push({ id: 'pair', title: 'Ворид кардани grant ва маълумот' });
      if (pairingState?.selectedPackage) actions.push({ id: 'open', title: 'Кушодани бастаи захирашуда' });
      if (offlineUsbWatch) actions.push({ id: 'usb-watch', title: usbWatchState?.enabled ? 'Худкор пешниҳод кардани USB: Фаъол (хомӯш кардан)' : 'Худкор пешниҳод кардани USB: Хомӯш (фаъол кардан)' });
      actions.push({ id: 'close', title: 'Пӯшидан' });
      const pick = await dialog.showMessageBox(win, {
        type: 'error', title: 'SmartMaktab', buttons: actions.map(x => x.title),
        defaultId: 0, cancelId: actions.length - 1,
        message: 'Пайвасти интернет нест ё саҳифа кушода нашуд.',
        detail: pairingState?.authorized
          ? `Иҷозати шахсӣ то ${pairingState.expiresAt} фаъол аст; он танҳо ба ҳамин ҳисоб, мактаб ва вазифа тааллуқ дорад.`
          : 'Бастаи имзошударо ва иҷозати шахсии аз телефон гирифташударо метавон ҷудогона ворид кард. Бе иҷозат танҳо пешнамоиши санҷишӣ дастрас аст.',
      });
      if (win.isDestroyed()) return;
      const action = actions[pick.response]?.id;
      if (action === 'retry') { void win.loadURL(LIVE_HOME); return; }
      if (action === 'stage') {
        const result = await offlineImport.run(win);
        if (result.status === 'preview') { if (!win.isDestroyed()) win.close(); return; }
        if (result.status !== 'cancelled') await dialog.showMessageBox(win, { type: 'info', message: result.status === 'selected' ? `Бастаи имзошуда (${result.version}) санҷида ва барои реҷаи офлайн интихоб шуд.` : result.status === 'staged' ? 'Бастаи имзошуда захира шуд, аммо интихоб нашуд. Барои кушодани он баста ва имзоро аз нав интихоб кунед.' : 'Баста дастрас ё дуруст нест.' });
        return showLoadError();
      }
      if (action === 'usb-watch') {
        await offlineUsbWatch.setConsent(win, !usbWatchState?.enabled);
        return showLoadError();
      }
      if (action === 'request') {
        try {
          const result = await offlinePairing.createRequest(win);
          if (result.status === 'request_saved') await dialog.showMessageBox(win, {
            type: 'info', message: 'Дархости компютер захира шуд.',
            detail: `Файлро ба телефон гузаронед. Рамзи тасдиқ: ${result.confirmationCode}. Дархост то ${result.expiresAt} амал мекунад.`,
          });
          else if (result.status !== 'cancelled') await dialog.showMessageBox(win, { type: 'error', message: 'Дархости компютер сохта нашуд.' });
        } catch { await dialog.showMessageBox(win, { type: 'error', message: 'Дархости компютер сохта нашуд.' }); }
        return showLoadError();
      }
      if (action === 'pair') {
        const result = await offlinePairing.importGrant(win);
        if (result.status === 'authorized') {
          const state = await offlinePairing.status();
          if (state.selectedPackage) {
            try { await launchOfflinePreview(); if (!win.isDestroyed()) win.close(); return; }
            catch { if (!win.isDestroyed()) await dialog.showMessageBox(win, { type: 'error', message: 'Иҷозат сабт шуд, аммо бастаи барномаи тасдиқшуда кушода нашуд. ZIP ва имзоро санҷед.' }); }
          } else await dialog.showMessageBox(win, { type: 'info', message: `Иҷозати шахсӣ то ${result.expiresAt} сабт шуд. Барои оғози кабинет бастаи ZIP ва имзои алоҳидаи Windows низ лозим аст.` });
        } else if (result.status !== 'cancelled') await dialog.showMessageBox(win, { type: 'error', message: 'Grant ё бастаи маълумот нодуруст, барои компютери дигар ё гузаштааст.' });
        return showLoadError();
      }
      if (action === 'open') {
        const confirm = await dialog.showMessageBox(win, {
          type: 'question', message: 'Бастаи санҷидашудаи SmartMaktab кушода шавад?',
          detail: 'Иҷозати шахсии амалкунанда кабинети офлайнро мекушояд; агар иҷозат набошад, танҳо пешнамоиши санҷишӣ кушода мешавад.',
          buttons: ['Не', 'Кушодан'], defaultId: 0, cancelId: 0,
        });
        if (confirm.response === 1) {
          try { await launchOfflinePreview(); if (!win.isDestroyed()) win.close(); return; }
          catch { if (!win.isDestroyed()) await dialog.showMessageBox(win, { type: 'error', message: 'Бастаи тасдиқшуда ёфт нашуд ё кушода нашуд. Аввал онро қабул кунед.' }); }
        }
        return showLoadError();
      }
      win.close();
    };
    showLoadError();
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    logStartupError('render-process-gone', JSON.stringify(details));
  });
  void win.webContents.session.clearCache()
    .catch(() => {})
    .then(() => win.loadURL(LIVE_HOME))
    .catch(err => logStartupError('loadURL', err));
  return win;
}

if (typeof app?.requestSingleInstanceLock === 'function') {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  }
}

function startDesktopApp() {
  app.commandLine?.appendSwitch?.('disable-http-cache');
  app.whenReady().then(() => {
    try {
      app.setAppUserModelId('tj.smartmaktab.app');
      const ses = session.defaultSession;
      applyOnlineSessionPermissions = targetSes => {
        targetSes.setPermissionCheckHandler((_wc, perm, url, detail) =>
          ownOrigin(url) && ownOrigin(detail?.embeddingOrigin || url) && ['media', 'fullscreen', 'clipboard-sanitized-write'].includes(perm),
        );
        targetSes.setPermissionRequestHandler((wc, permission, respond, details) => {
          if (!ownOrigin(details.requestingUrl) || !own(wc.getURL()) || details.isMainFrame === false) {
            respond(false);
            return;
          }
          if (['fullscreen', 'clipboard-sanitized-write'].includes(permission)) {
            respond(true);
            return;
          }
          if (permission !== 'media') {
            respond(false);
            return;
          }
          const kinds = details.mediaTypes || [];
          dialog.showMessageBox(BrowserWindow.fromWebContents(wc), {
            type: 'question',
            buttons: ['Не', 'Як маротиба иҷозат додан'],
            defaultId: 0,
            cancelId: 0,
            message: `SmartMaktab дастрасӣ мепурсад: ${kinds.map(x => (x === 'audio' ? 'микрофон' : x === 'video' ? 'камера' : 'медиа')).join(', ')}.`,
          }).then(r => respond(r.response === 1), () => respond(false));
        });
      };
      applyOnlineSessionPermissions(ses);

      ipcMain.handle('sm:open-file', async event => {
        if (!own(event.senderFrame?.url) || !own(event.sender.getURL())) return false;
        const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
          properties: ['openFile'],
          filters: [{ name: 'Ҳуҷҷатҳо ва медиа', extensions: ['pdf', 'docx', 'png', 'jpg', 'mp3', 'mp4', 'wav', 'txt'] }],
        });
        return !result.canceled && /[.](pdf|docx|png|jpg|mp3|mp4|wav|txt)$/i.test(result.filePaths[0]) && !(await shell.openPath(result.filePaths[0]));
      });

      // No import is enabled until distinct Ed25519 public keys are pinned in the release build.
      offlineImport = createOfflineImportController({
        dialog, storeRoot: offlineStoreRoot(), trustedPublicKey: offlinePublicKey,
        preview: launchOfflinePreview,
        isAuthorized: async () => Boolean(await offlinePairing?.context()),
        discoverRoots: () => discoverMountedDriveRoots(),
      });
      offlinePairing = createOfflinePairingController({ dialog, safeStorage, storeRoot: offlinePairingRoot(), packageStoreRoot: offlineStoreRoot(),
        packagePublicKey: offlinePublicKey, grantPublicKey: offlineGrantPublicKey,
        discoverRoots: () => discoverMountedDriveRoots() });
      offlineUsbWatch = createOfflineUsbWatcher({
        settingsFile: offlineUsbWatchFile(),
        discoverRoots: () => discoverMountedDriveRoots(),
        dialog,
        getWindow: () => BrowserWindow.getFocusedWindow() || mainWindow || authorizedOfflineWindow,
        importProgramFromUsb: (_win, { packagePath, signaturePath }) => offlineImport.stageFromPaths(packagePath, signaturePath, { select: true }),
        importGrantFromUsb: (win, { grantPath, dataPath }) => offlinePairing.importGrant(win, { grantPath, dataPath }),
        getExpectedRequestId: () => offlinePairing.expectedRequestId(),
        onImported: async (win, { programResult, grantResult }) => {
          const msgs = [];
          if (programResult) {
            msgs.push(programResult.status === 'selected'
              ? `Бастаи веб (${programResult.version}) санҷида ва барои офлайн интихоб шуд.`
              : 'Бастаи веб қабул нашуд (имзо ё версияро санҷед).');
          }
          if (grantResult) {
            msgs.push(grantResult.status === 'authorized'
              ? `Иҷозати шахсӣ то ${grantResult.expiresAt} фаъол шуд.`
              : grantResult.status === 'pair_request_required'
                ? 'Аввал дар ин компютер дархости пайвастшавӣ (.pair.json) созед.'
                : 'Grant ё бастаи маълумот қабул нашуд.');
          }
          const pairingState = await offlinePairing.status().catch(() => ({ authorized: false, selectedPackage: false }));
          if (pairingState.authorized && pairingState.selectedPackage) {
            const openAsk = await dialog.showMessageBox(win || undefined, {
              type: 'question',
              title: 'SmartMaktab — Офлайн омода аст',
              message: msgs.join('\n') || 'Файлҳои офлайн қабул шуданд.',
              detail: 'Кабинети офлайн ҳозир кушода шавад?',
              buttons: ['Баъдтар', 'Кушодани кабинети офлайн'],
              defaultId: 1,
              cancelId: 0,
            });
            if (openAsk.response === 1) await launchOfflinePreview().catch(() => {});
          } else if (msgs.length) {
            await dialog.showMessageBox(win || undefined, {
              type: 'info',
              title: 'SmartMaktab — Натиҷаи USB',
              message: msgs.join('\n'),
            });
          }
        },
      });
      void offlineUsbWatch.start().catch(() => {});
      app.on('will-quit', () => { offlineUsbWatch?.stop(); void stopDirectDocSync(); });
      const isOwnMainFrame = event => !!event.senderFrame && event.senderFrame === event.sender.mainFrame &&
        own(event.senderFrame.url) && own(event.sender.getURL());
      const isOfflineMainFrame = event => offlinePreviewContents.has(event.sender) && !!event.senderFrame && event.senderFrame === event.sender.mainFrame;
      const isDirectSyncAllowed = event => isOwnMainFrame(event) || (isOfflineMainFrame(event) && offlinePreviewContexts.get(event.sender)?.personal === true);
      ipcMain.handle('sm:direct-doc-sync:interfaces', event => isDirectSyncAllowed(event) ? listPrivateIpv4() : []);
      ipcMain.handle('sm:direct-doc-sync:start', async (event, host, transferCode) => {
        if (!isDirectSyncAllowed(event) || typeof host !== 'string' || (transferCode != null && !/^[23456789A-KM-NP-Z]{3}-[23456789A-KM-NP-Z]{3}-[23456789A-KM-NP-Z]{3}$/.test(String(transferCode).toUpperCase()))) return { status: 'denied' };
        if (!listPrivateIpv4().some(item => item.address === host)) return { status: 'failed', reason: 'invalid_interface' };
        if (directDocSyncServer) return { status: 'busy' };
        const sender = event.sender;
        let server = null;
        const askRendererToSync = envelope => new Promise((resolve, reject) => {
          if (sender.isDestroyed() || (!own(sender.getURL()) && !offlinePreviewContents.has(sender))) return reject(new Error('sender_unavailable'));
          const requestId = crypto.randomBytes(16).toString('hex');
          const timer = setTimeout(() => {
            directDocSyncRequests.delete(requestId);
            reject(new Error('request_timeout'));
            void stopDirectDocSync();
          }, 120000);
          directDocSyncRequests.set(requestId, { owner: sender, resolve, reject, timer });
          sender.send('sm:direct-doc-sync:incoming', { requestId, envelope });
        });
        const transferRoot = path.join(app.getPath('userData'), 'direct-sync-incoming');
        fsSync.mkdirSync(transferRoot, { recursive: true, mode: 0o700 });
        server = createDirectDocSyncServer({
          packageTransferCode: transferCode || '',
          tempRoot: transferRoot,
          onComplete: () => { if (directDocSyncServer === server) void stopDirectDocSync({ drain: true }); },
          onSnapshot: askRendererToSync,
          onBundle: async bundle => {
            const ownerWindow = BrowserWindow.fromWebContents(sender);
            const answer = await dialog.showMessageBox(ownerWindow || undefined, {
              type: 'warning', title: 'SmartMaktab — бастаи имзошуда',
              message: `Телефон бастаи офлайн ${bundle.package.version}-ро мефиристад. Қабул ва санҷидани имзои он?`,
              detail: `Архив: ${bundle.package.archiveName} (${bundle.package.archiveSize} байт)\nИмзо: ${bundle.package.signatureName}\nБаста танҳо санҷида ва марҳилабандӣ мешавад; худкор фаъол намешавад.`,
              buttons: ['Рад кардан', 'Қабул ва санҷидан'], defaultId: 0, cancelId: 0,
            });
            let packageResult = { status: 'declined' };
            if (answer.response === 1) {
              packageResult = await offlineImport.stageFromPaths(bundle.package.archivePath, bundle.package.signaturePath, { select: false });
            }
            const documentAnswer = await askRendererToSync(bundle.envelope);
            return { format: 'smartmaktab.direct-sync.bundle-response.v1', documents: documentAnswer, offlinePackage: packageResult };
          },
        });
        try {
          const listening = await server.start(host);
          directDocSyncServer = server;
          directDocSyncOwner = sender;
          sender.once('destroyed', () => { if (directDocSyncOwner === sender) void stopDirectDocSync(); });
          return { status: 'listening', ...listening };
        } catch (error) {
          await server.stop();
          return { status: 'failed', reason: error?.code || 'listen_failed' };
        }
      });
      ipcMain.handle('sm:direct-doc-sync:reply', (event, requestId, response) => {
        if (!isDirectSyncAllowed(event) || typeof requestId !== 'string' || !response || typeof response !== 'object') return { ok: false, reason: 'denied' };
        const pending = directDocSyncRequests.get(requestId);
        if (!pending || pending.owner !== event.sender) return { ok: false, reason: 'not_found' };
        clearTimeout(pending.timer);
        directDocSyncRequests.delete(requestId);
        pending.resolve(response);
        return { ok: true };
      });
      ipcMain.handle('sm:direct-doc-sync:stop', event => isDirectSyncAllowed(event) && directDocSyncOwner === event.sender
        ? stopDirectDocSync().then(() => ({ ok: true })) : { ok: false, reason: 'denied' });
      ipcMain.handle('sm:offline:status', async event => isOwnMainFrame(event) ? offlineImport.status() : { available: false });
      ipcMain.handle('sm:offline:stage', async event => {
        if (!isOwnMainFrame(event)) return { status: 'denied' };
        return offlineImport.run(BrowserWindow.fromWebContents(event.sender));
      });
      ipcMain.handle('sm:offline:pairingStatus', event => isOwnMainFrame(event) ? offlinePairing.status() : { configured: false });
      ipcMain.handle('sm:offline:createPairingRequest', async event => isOwnMainFrame(event)
        ? offlinePairing.createRequest(BrowserWindow.fromWebContents(event.sender)) : { status: 'denied' });
      ipcMain.handle('sm:offline:importGrant', async event => isOwnMainFrame(event)
        ? offlinePairing.importGrant(BrowserWindow.fromWebContents(event.sender)) : { status: 'denied' });
      ipcMain.handle('sm:offline:openCabinet', async event => {
        if (!isOwnMainFrame(event)) return { status: 'denied' };
        const state = await offlinePairing.status().catch(() => ({ authorized: false, selectedPackage: false }));
        if (!state.selectedPackage) return { status: 'no_package' };
        try {
          const opened = await launchOfflinePreview();
          return { status: opened?.authorized ? 'opened_authorized' : 'opened_preview', version: opened?.version || null };
        } catch {
          return { status: 'failed' };
        }
      });
      ipcMain.handle('sm:offline:usbWatchStatus', async event => isOwnMainFrame(event) ? offlineUsbWatch.status() : { enabled: false });
      ipcMain.handle('sm:offline:setUsbWatchConsent', async (event, enabled) => isOwnMainFrame(event)
        ? offlineUsbWatch.setConsent(BrowserWindow.fromWebContents(event.sender), Boolean(enabled)) : { status: 'denied', enabled: false });
      ipcMain.on('sm:offline:contextSync', event => { event.returnValue = isOfflineMainFrame(event) ? offlinePreviewContexts.get(event.sender) || null : null; });
      ipcMain.handle('sm:offline:context', async event => isOfflineMainFrame(event) ? offlinePairing.context() : null);
      ipcMain.handle('sm:offline:getItem', async (event, key) => isOfflineMainFrame(event) && typeof key === 'string' && key.length <= 512 ? offlinePairing.getItem(key) : null);
      ipcMain.handle('sm:offline:setItem', async (event, key, value) => isOfflineMainFrame(event) && typeof key === 'string' && key.length <= 512 && typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 10 * 1024 * 1024 ? offlinePairing.setItem(key, value) : false);
      ipcMain.handle('sm:offline:removeItem', async (event, key) => isOfflineMainFrame(event) && typeof key === 'string' && key.length <= 512 ? offlinePairing.removeItem(key) : false);
      ipcMain.handle('sm:offline:saveTransferFile', async (event, fileName, content) => {
        if (!isOfflineMainFrame(event)) return { ok: false, reason: 'denied' };
        if (!offlinePreviewContexts.get(event.sender)?.personal) return { ok: false, reason: 'not_authorized' };
        const safeName = String(fileName || '').trim();
        if (!/^smartmaktab-[a-z0-9-]{1,80}-[0-9]{4}-[0-9]{2}-[0-9]{2}-[A-Za-z0-9_-]{1,32}\.smphone\.json$/.test(safeName)) {
          return { ok: false, reason: 'invalid_filename' };
        }
        if (typeof content !== 'string' || content.length < 2 || Buffer.byteLength(content, 'utf8') > 12 * 1024 * 1024) {
          return { ok: false, reason: 'invalid_size' };
        }
        const hostWin = BrowserWindow.fromWebContents(event.sender);
        const picked = await dialog.showSaveDialog(hostWin, {
          title: 'Захира кардани файли интиқол ба телефон',
          defaultPath: safeName,
          filters: [{ name: 'SmartMaktab Transfer', extensions: ['json'] }],
        });
        if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true };
        const tmp = `${picked.filePath}.${process.pid}.${Date.now()}.part`;
        try {
          await fsSync.promises.writeFile(tmp, content, { flag: 'wx', mode: 0o600 });
          await fsSync.promises.rename(tmp, picked.filePath);
          return { ok: true, fileName: path.basename(picked.filePath) };
        } catch {
          await fsSync.promises.unlink(tmp).catch(() => {});
          return { ok: false, reason: 'write_failed' };
        }
      });

      ipcMain.handle('sm:app:checkRelease', async event => {
        if (!own(event.senderFrame?.url) || !own(event.sender.getURL())) return { status: 'denied' };
        try {
          const currentVersion = String(app.getVersion?.() || '1.0.0');
          const releases = await fetchGithubReleasesJson();
          const winRel = (Array.isArray(releases) ? releases : []).find(
            r => !r.draft && /^windows-(?:unsigned-)?v\d+\.\d+\.\d+$/.test(r.tag_name || ''),
          );
          if (!winRel) return { status: 'none', currentVersion };
          const latestVersion = String(winRel.tag_name).replace(/^windows-(?:unsigned-)?v/, '');
          const setupAsset = (winRel.assets || []).find(a => /Windows-Setup/i.test(a.name || ''))
            || (winRel.assets || []).find(a => /\.exe$/i.test(a.name || ''));
          const cmp = (a, b) => {
            const pa = a.split('.').map(Number);
            const pb = b.split('.').map(Number);
            for (let i = 0; i < 3; i++) {
              if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
            }
            return 0;
          };
          let buildCommit = '';
          try {
            const pkgMeta = JSON.parse(fsSync.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
            buildCommit = String(pkgMeta?.smCommit || '').trim().toLowerCase();
          } catch {}
          const relCommit = String(winRel.target_commitish || '').trim().toLowerCase();
          const versionCmp = cmp(latestVersion, currentVersion);
          const sameVerRebuilt = versionCmp === 0 && /^[0-9a-f]{40}$/.test(buildCommit) && /^[0-9a-f]{40}$/.test(relCommit) && buildCommit !== relCommit;
          const hasUpdate = versionCmp > 0 || sameVerRebuilt;
          return {
            status: hasUpdate ? 'available' : 'up-to-date',
            currentVersion,
            latestVersion,
            releaseUrl: winRel.html_url || 'https://github.com/smartmaktabtj/smartmaktab/releases',
            downloadUrl: setupAsset?.browser_download_url || winRel.html_url || '',
            assetName: setupAsset?.name || '',
          };
        } catch {
          return { status: 'network', currentVersion: String(app.getVersion?.() || '1.0.0') };
        }
      });

      let releaseDownloadBusy = false;
      ipcMain.handle('sm:app:downloadRelease', async (event, kind) => {
        if (!isOwnMainFrame(event) || !['exe','offline'].includes(kind)) return {status:'denied'};
        if (releaseDownloadBusy) return {status:'busy'};
        releaseDownloadBusy = true;
        const win = BrowserWindow.fromWebContents(event.sender);
        let tempDir = null;
        const progress = (bytes,total) => {
          if (!win || win.isDestroyed()) return;
          const percent = Math.min(100,Math.floor(bytes*100/total));
          win.setProgressBar(percent/100);
          if (!event.sender.isDestroyed() && own(event.sender.getURL())) event.sender.send('sm:app:downloadProgress',{kind,percent});
        };
        try {
          const releases = await fetchGithubReleasesJson();
          if (kind === 'exe') {
            const asset = selectAsset(releases,'exe');
            if (!asset) return {status:'unavailable'};
            const choice = await dialog.showSaveDialog(win,{title:'Захира кардани насбкунандаи Windows (бе имзо)',defaultPath:asset.name,filters:[{name:'Windows installer',extensions:['exe']}]});
            if (choice.canceled || !choice.filePath) return {status:'cancelled'};
            await downloadAsset(asset,choice.filePath,progress);
            return {status:'saved',name:asset.name};
          }
          const zip = selectAsset(releases,'zip');
          const sig = zip && selectAsset(releases.filter(r=>r.tag_name===zip.tag),'sig');
          if (!zip || !sig || !offlinePublicKey) return {status:'unavailable'};
          const consent = await dialog.showMessageBox(win,{type:'question',message:'Бастаи офлайн боргирӣ ва санҷида шавад?',detail:'Баста бе иҷозати шахсӣ кабинети офлайнро фаъол намекунад.',buttons:['Бекор кардан','Боргирӣ'],defaultId:0,cancelId:0});
          if (consent.response !== 1) return {status:'cancelled'};
          tempDir = await fsSync.promises.mkdtemp(path.join(os.tmpdir(),'smartmaktab-download-'));
          const zipPath=path.join(tempDir,zip.name), sigPath=path.join(tempDir,sig.name), total=zip.size+sig.size;
          await downloadAsset(zip,zipPath,(n)=>progress(n,total));
          await downloadAsset(sig,sigPath,(n)=>progress(zip.size+n,total));
          const [archive,signature] = await Promise.all([fsSync.promises.readFile(zipPath),fsSync.promises.readFile(sigPath)]);
          await fsSync.promises.mkdir(offlineStoreRoot(),{recursive:true,mode:0o700});
          const result = await stagePackage(offlineStoreRoot(),archive,signature,offlinePublicKey);
          const activate = await dialog.showMessageBox(win,{type:'question',message:'Бастаи тасдиқшуда барои истифодаи ояндаи офлайн интихоб шавад?',detail:'Бе иҷозати шахсии амалкунанда кабинет дастрас намешавад.',buttons:['Ҳоло не','Интихоб кардан'],defaultId:0,cancelId:0});
          if (activate.response === 1) await selectPackage(offlineStoreRoot(),result.sha256,offlinePublicKey);
          const save = await dialog.showMessageBox(win,{type:'question',message:'Файлҳои ZIP ва SIG низ дар ҷузвдон захира шаванд?',detail:'Барои интиқол ба компютери дигар ҳар ду файл лозим аст. Файлҳои мавҷуда иваз карда намешаванд.',buttons:['Не','Интихоби ҷузвдон'],defaultId:0,cancelId:0});
          let exported = false, exportFailed = false;
          if (save.response === 1) {
            const folder = await dialog.showOpenDialog(win,{title:'Ҷузвдон барои ZIP ва SIG',properties:['openDirectory','createDirectory']});
            if (!folder.canceled && folder.filePaths.length === 1) {
              try { await exportPair(folder.filePaths[0],[{name:zip.name,bytes:archive},{name:sig.name,bytes:signature}]); exported = true; }
              catch { exportFailed = true; }
            }
          }
          return {status:'staged',version:result.version,selected:activate.response===1,exported,exportFailed};
        } catch { return {status:'failed'}; }
        finally {
          if (tempDir) await fsSync.promises.rm(tempDir,{recursive:true,force:true}).catch(()=>{});
          if (win && !win.isDestroyed()) win.setProgressBar(-1);
          releaseDownloadBusy = false;
        }
      });

      ipcMain.handle('sm:app:openDownload', async (event, url) => {
        if (!own(event.senderFrame?.url) || !own(event.sender.getURL())) return false;
        if (external(url)) {
          await shell.openExternal(url);
          return true;
        }
        return false;
      });

      const VIRTUAL_PRINTER_RE = /(pdf|xps|onenote|fax|send to|document writer|snagit|cutepdf|foxit|nitro|dopdf|bullzip|primopdf|microsoft print)/i;
      ipcMain.handle('sm:print-protected', async (event, payload) => {
        if (!own(event.senderFrame?.url) || !own(event.sender.getURL())) {
          return { ok: false, error: 'forbidden' };
        }
        const hostWin = BrowserWindow.fromWebContents(event.sender);
        if (!hostWin || hostWin.isDestroyed()) return { ok: false, error: 'no_window' };

        const printers = await event.sender.getPrintersAsync().catch(() => []);
        const physical = (Array.isArray(printers) ? printers : []).filter(
          (p) => p?.name && !VIRTUAL_PRINTER_RE.test(`${p.name} ${p.displayName || ''} ${p.description || ''}`),
        );
        if (!physical.length) {
          return {
            ok: false,
            error: 'Принтери физикӣ ёфт нашуд. Чопи виртуалӣ (PDF/XPS) дар SmartMaktab манъ аст.',
          };
        }

        let selectedPrinter = physical.find((p) => p.isDefault) || physical[0];
        if (physical.length > 1) {
          const pick = await dialog.showMessageBox(hostWin, {
            type: 'question',
            title: 'Интихоби принтери физикӣ — SmartMaktab',
            message: 'Принтерро барои чопи ҳуҷҷат интихоб кунед (чоп ба PDF манъ аст):',
            buttons: [...physical.map((p) => p.displayName || p.name), 'Бекор кардан'],
            cancelId: physical.length,
            defaultId: Math.max(0, physical.findIndex((p) => p.name === selectedPrinter.name)),
          });
          if (pick.response >= physical.length) {
            return { ok: false, cancelled: true };
          }
          selectedPrinter = physical[pick.response];
        }

        const orient = payload?.pageOrientation === 'landscape' ? 'landscape' : 'portrait';
        const m = payload?.pageMarginsMm || {};
        const numOr = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
        const top = Math.max(0, Math.min(50, numOr(m.top, 20)));
        const right = Math.max(0, Math.min(50, numOr(m.right, 15)));
        const bottom = Math.max(0, Math.min(50, numOr(m.bottom, 20)));
        const left = Math.max(0, Math.min(50, numOr(m.left, 30)));
        const safeHtml = String(payload?.html || '<p></p>')
          .replace(/<\s*script\b[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '');

        const printWin = new BrowserWindow({
          show: false,
          parent: hostWin,
          webPreferences: {
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            javascript: false,
          },
        });
        try {
          const docHtml = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4 ${orient};margin:0mm}body{margin:0;padding:${top}mm ${right}mm ${bottom}mm ${left}mm;font-family:'Times New Roman',Georgia,serif;font-size:14pt;line-height:1.35;color:#111}table{width:100%;border-collapse:collapse}td,th{border:1px solid #334155;padding:4pt 6pt}img.sm-pdf-page-img{display:block;width:100%;height:auto;page-break-after:always;break-after:page}img.sm-pdf-page-img:last-child{page-break-after:auto;break-after:auto}hr.sm-page-break{border:0;height:0;page-break-before:always;break-before:page}</style></head><body>${safeHtml}</body></html>`;
          await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(docHtml)}`);
          const printResult = await new Promise((resolve) => {
            printWin.webContents.print(
              {
                silent: true,
                printBackground: true,
                margins: { marginType: 'none' },
                deviceName: selectedPrinter.name,
                landscape: orient === 'landscape',
              },
              (success, failureReason) => {
                resolve(success ? { ok: true, printer: selectedPrinter.name } : { ok: false, error: failureReason || 'print_failed' });
              },
            );
          });
          return printResult;
        } finally {
          if (!printWin.isDestroyed()) printWin.destroy();
        }
      });

      create();
      app.on('activate', () => {
        if (!BrowserWindow.getAllWindows().length) create();
      });
    } catch (err) {
      logStartupError('whenReady', err);
      try { dialog.showErrorBox('SmartMaktab — Хатои оғоз', String(err?.message || err)); } catch {}
    }
  });
  app.on('window-all-closed', () => app.quit());
}

if (require.main === module) {
  startDesktopApp();
}

module.exports = { own, external, startDesktopApp };
