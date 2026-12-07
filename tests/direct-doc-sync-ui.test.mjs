import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = relative => readFile(new URL(relative, import.meta.url), 'utf8');

test('local document sync is cloud-only, with automatic retry and no USB/QR entry points', async () => {
  const sidebar = await read('../shared/doc-sidebar.mjs');
  const shell = await read('../shared/native-shell.mjs');
  const cloudUi = await read('../shared/cloud-workspace-ui.mjs');
  const serviceWorker = await read('../sw.js');
  assert.match(serviceWorker, /smartmaktab-shell-v1/);
  assert.match(serviceWorker, /url\.origin !== self\.location\.origin/);
  assert.match(serviceWorker, /!url\.pathname\.includes\('\/rest\/v1\/'\)/);
  assert.match(serviceWorker, /cache\.match\('\.\/'\)/);
  assert.match(sidebar, /syncPendingWhenOnline/);
  assert.match(sidebar, /addEventListener\?\.\('online'/);
  assert.match(sidebar, /addEventListener\('visibilitychange'/);
  assert.match(sidebar, /sync\.sendPending\(\)/, 'previously queued records retain the cloud sync worker');
  assert.doesNotMatch(sidebar, /\['local', t\.tabLocal\]|\['local', 'save', t\.tabLocal\]|smLocalPane|smLocalNewDoc|smLocalNewFolder|smLocalCloudSync|Дар ин компютер|Ҳамоҳангсозӣ \/ Синхронизация|ҳуҷҷат нест\. Папка ва ҳуҷҷат созед/, 'the local-doc pane and its controls, sync action, and empty-state copy are gone');
  assert.doesNotMatch(sidebar, /sm:launch-direct-sync|smDirectSyncQr|BarcodeDetector/);
  assert.doesNotMatch(shell, /cabinetDirectSyncTrigger|downloadOfflineWindowsForSync/);
  assert.doesNotMatch(cloudUi, /offlinePairingBox|bindOfflinePairingActions|issueOfflineGrantAndBundle/);
});

test('retired offline/resume paths are not offered on startup and Windows load errors require internet', async () => {
  const wizard = await read('../startup/wizard.js');
  const fileViewer = await read('../startup/file-viewer.js');
  const windows = await read('../native/windows/main.cjs');
  const windowsPreload = await read('../native/windows/preload.cjs');
  const android = await read('../native/android/app/src/main/java/tj/smartmaktab/app/MainActivity.java');
  assert.doesNotMatch(wizard, /mayResumeOffline|hasValidOfflineLicense/);
  assert.match(fileViewer, /const useFileViewer=false/);
  assert.match(fileViewer, /const openOfflineRoute=null/);
  assert.doesNotMatch(windowsPreload, /sm:offline|sm:direct-doc-sync/);
  assert.doesNotMatch(android, /PhoneTransferBridge|exchangeDirectSyncBundle|downloadOfflineWindowsForSync/);
  assert.match(android, /view\.loadUrl\(LIVE_HOME\)/);
  assert.doesNotMatch(android, /LIVE_HOME\+\(resumeRoute/);
  assert.doesNotMatch(wizard, /updOffline(?:Import|PcDownload|Download)Btn/);
  assert.match(windows, /Барои ворид шудан ба интернет пайваст шавед/);
  assert.doesNotMatch(windows, /Қабули бастаи ZIP ва имзо|Ворид кардани grant ва маълумот|Худкор пешниҳод кардани USB/);
});
