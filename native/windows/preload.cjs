'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('SmartMaktabWindows', {
  openFile: () => ipcRenderer.invoke('sm:open-file'),
  checkAppRelease: () => ipcRenderer.invoke('sm:app:checkRelease'),
  openAppDownload: url => ipcRenderer.invoke('sm:app:openDownload', url),
  downloadRelease: () => ipcRenderer.invoke('sm:app:downloadRelease', 'exe'),
  onDownloadProgress: callback => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('sm:app:downloadProgress', (_event, progress) => callback(progress));
  },
});

contextBridge.exposeInMainWorld('smartmaktabDesktop', {
  isDesktopApp: true,
  printProtected: payload => ipcRenderer.invoke('sm:print-protected', payload),
});
