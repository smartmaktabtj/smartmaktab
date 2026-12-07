import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sidebar = await readFile(new URL('../shared/doc-sidebar.mjs', import.meta.url), 'utf8');
const cloudUi = await readFile(new URL('../shared/cloud-workspace-ui.mjs', import.meta.url), 'utf8');

test('local documents exposes the direct USB-tether action on both native clients and explains browser limits', () => {
  assert.match(sidebar, /directSyncPcButton:\s*'[^']+'/);
  assert.match(sidebar, /directSyncPhoneButton:\s*'[^']+'/);
  assert.match(sidebar, /direct\.textContent = desktopBridge \? t\.directSyncPcButton : phoneBridge \? t\.directSyncPhoneButton : t\.directSyncButton/);
  assert.match(sidebar, /directSyncNotSupported:/);
  assert.match(sidebar, /syncBar\.appendChild\(direct\)/);
  assert.match(sidebar, /syncSendChoice:/);
  assert.match(sidebar, /syncReceiveChoice:/);
  assert.match(sidebar, /chooseSyncDirection\(t\)/);
  assert.match(sidebar, /smDirectSyncQr/);
  assert.match(sidebar, /BarcodeDetector/);
  assert.match(sidebar, /smartmaktab\.direct-sync-pair\.v1/);
  assert.match(sidebar, /promptDirectSyncCode/);
  assert.match(sidebar, /normalizeAccessCode\(input\.value\)/);
  assert.match(sidebar, /raw\.match\(\/\.\{1,3\}\/g\)\?\.join\('-'\)/);
  assert.match(sidebar, /document\.addEventListener\('sm:launch-direct-sync'/);
  assert.doesNotMatch(sidebar, /syncOfflineOptions:/, 'offline options are separated from the send/receive chooser');
  assert.match(sidebar, /direction_mismatch/);
  assert.match(sidebar, /smLocalSyncProgress/);
  assert.match(sidebar, /directSyncTransferring/);
});

test('the offline grant workflow is reachable from the unified sync entry but still gated by approved membership', async () => {
  assert.match(cloudUi, /sm:open-sync-offline-options/);
  const shell = await readFile(new URL('../shared/native-shell.mjs', import.meta.url), 'utf8');
  assert.match(shell, /cabinetDirectSyncTrigger/);
  assert.match(shell, /sm:launch-direct-sync/);
  assert.match(shell, /downloadOfflineWindowsForSync/);
  assert.match(cloudUi, /openSystemPanel\(\)/);
  assert.match(cloudUi, /const canPair=Boolean\(client\.session\?\.access_token/);
  assert.match(cloudUi, /stageOfflinePackage\(\)/, 'Windows retains the signature-checked staging path');
  assert.match(cloudUi, /downloadOfflineWindowsForSync/, 'Android stores the signed ZIP/SIG pair in app-private storage for the QR transfer');
  assert.match(cloudUi, /sm:android-download-progress/, 'Android download progress is reflected in the shared panel');
  assert.match(sidebar, /hasOfflinePackageForSync/);
  assert.match(sidebar, /exchangeDirectSyncBundle\(endpoint\.host, endpoint\.port/);
  assert.match(sidebar, /offlinePackage\?\.status/);
  const android = await readFile(new URL('../native/android/app/src/main/java/tj/smartmaktab/app/UsbTetherDocSync.java', import.meta.url), 'utf8');
  assert.match(android, /smartmaktab\.direct-sync\.bundle\.v1/);
  assert.match(android, /packageProof\(/);
  const windows = await readFile(new URL('../native/windows/main.cjs', import.meta.url), 'utf8');
  assert.match(windows, /stageFromPaths\(bundle\.package\.archivePath, bundle\.package\.signaturePath, \{ select: false \}\)/);
});

test('the local-doc pane no longer exposes the obsolete file-transfer controls but keeps cloud sync in the unified entry', async () => {
  assert.doesNotMatch(sidebar, /smLocalPhone(?:Send|Answer|Receive)/);
  assert.doesNotMatch(sidebar, /phone-transfer-ui\.mjs/);
  assert.doesNotMatch(sidebar, /id = 'smLocalSyncSend'/, 'cloud upload is no longer a separate sidebar button');
  assert.match(sidebar, /sendLocalDocuments\(\)/, 'browser-only cloud upload remains available');
  assert.match(sidebar, /runSimpleSyncWorkflow\(\)/, 'native sync is launched through the simple send/receive flow');
  assert.match(sidebar, /desktopBridge && !phoneBridge\) syncBar\.appendChild\(direct\)|!desktopBridge && !phoneBridge\) syncBar\.appendChild\(direct\)/);
  const main = await readFile(new URL('../native/windows/main.cjs', import.meta.url), 'utf8');
  assert.match(main, /const selected = await selectPackage\(offlineStoreRoot\(\),result\.sha256,offlinePublicKey\)/);
  assert.doesNotMatch(main, /showOpenDialog\(win,\{title:'Ҷузвдон барои ZIP ва SIG'/, 'online package download no longer asks for an export folder');
  assert.match(main, /activated:false/);
});
