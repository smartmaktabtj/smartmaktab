'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('SmartMaktabWindows', {
  openFile: () => ipcRenderer.invoke('sm:open-file'),
  checkAppRelease: () => ipcRenderer.invoke('sm:app:checkRelease'),
  openAppDownload: url => ipcRenderer.invoke('sm:app:openDownload', url),
  offlinePackageStatus: () => ipcRenderer.invoke('sm:offline:status'),
  stageOfflinePackage: () => ipcRenderer.invoke('sm:offline:stage'),
});

contextBridge.exposeInMainWorld('smartmaktabDesktop', {
  isDesktopApp: true,
  printProtected: payload => ipcRenderer.invoke('sm:print-protected', payload),
});
