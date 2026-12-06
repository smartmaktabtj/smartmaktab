'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('SmartMaktabWindows', {
  openFile: () => ipcRenderer.invoke('sm:open-file'),
  checkAppRelease: () => ipcRenderer.invoke('sm:app:checkRelease'),
  openAppDownload: url => ipcRenderer.invoke('sm:app:openDownload', url),
  downloadRelease: kind => ipcRenderer.invoke('sm:app:downloadRelease', kind),
  onDownloadProgress: callback => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('sm:app:downloadProgress', (_event, progress) => callback(progress));
  },
  offlinePackageStatus: () => ipcRenderer.invoke('sm:offline:status'),
  stageOfflinePackage: () => ipcRenderer.invoke('sm:offline:stage'),
  offlinePairingStatus: () => ipcRenderer.invoke('sm:offline:pairingStatus'),
  createOfflinePairingRequest: () => ipcRenderer.invoke('sm:offline:createPairingRequest'),
  importOfflineGrant: () => ipcRenderer.invoke('sm:offline:importGrant'),
  openOfflineCabinet: () => ipcRenderer.invoke('sm:offline:openCabinet'),
  usbWatchStatus: () => ipcRenderer.invoke('sm:offline:usbWatchStatus'),
  setUsbWatchConsent: enabled => ipcRenderer.invoke('sm:offline:setUsbWatchConsent', Boolean(enabled)),
  directDocSyncInterfaces: () => ipcRenderer.invoke('sm:direct-doc-sync:interfaces'),
  startDirectDocSync: (address, transferCode) => ipcRenderer.invoke('sm:direct-doc-sync:start', address, transferCode),
  replyDirectDocSync: (requestId, response) => ipcRenderer.invoke('sm:direct-doc-sync:reply', requestId, response),
  stopDirectDocSync: () => ipcRenderer.invoke('sm:direct-doc-sync:stop'),
  onDirectDocSyncRequest: callback => {
    if (typeof callback !== 'function') return;
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('sm:direct-doc-sync:incoming', listener);
    return () => ipcRenderer.removeListener('sm:direct-doc-sync:incoming', listener);
  },
});

contextBridge.exposeInMainWorld('smartmaktabDesktop', {
  isDesktopApp: true,
  printProtected: payload => ipcRenderer.invoke('sm:print-protected', payload),
});
