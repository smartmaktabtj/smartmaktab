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
  assert.match(sidebar, /sm:open-sync-offline-options/);
  assert.match(sidebar, /smartmaktab\.direct-sync-pair\.v1/);
  assert.match(sidebar, /direction_mismatch/);
  assert.match(sidebar, /smLocalSyncProgress/);
  assert.match(sidebar, /directSyncTransferring/);
});

test('the offline grant workflow is reachable from the unified sync entry but still gated by approved membership', async () => {
  assert.match(sidebar, /syncOfflineOptions:/);
  assert.match(cloudUi, /sm:open-sync-offline-options/);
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

test('the local-doc pane no longer exposes the obsolete file-transfer controls but keeps cloud sync in the unified entry', () => {
  assert.doesNotMatch(sidebar, /smLocalPhone(?:Send|Answer|Receive)/);
  assert.doesNotMatch(sidebar, /phone-transfer-ui\.mjs/);
  assert.doesNotMatch(sidebar, /id = 'smLocalSyncSend'/, 'cloud upload is no longer a separate sidebar button');
  assert.match(sidebar, /sendLocalDocuments\(\)/, 'cloud upload remains reachable from the unified sync entry');
  assert.match(sidebar, /chooseSyncTarget\(t\)/, 'sending lets the user choose nearby device or cloud system');
});
