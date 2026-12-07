import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = relative => readFile(new URL(relative, import.meta.url), 'utf8');

test('USB/QR document transfer is not reachable from the shipped application', async () => {
  const [sidebar, shell, android, windowsPreload, cloudUi] = await Promise.all([
    read('../shared/doc-sidebar.mjs'),
    read('../shared/native-shell.mjs'),
    read('../native/android/app/src/main/java/tj/smartmaktab/app/MainActivity.java'),
    read('../native/windows/preload.cjs'),
    read('../shared/cloud-workspace-ui.mjs'),
  ]);
  assert.doesNotMatch(sidebar, /direct-doc-sync|phone-transfer-ui|sm:launch-direct-sync|smDirectSyncQr/);
  assert.doesNotMatch(shell, /cabinetDirectSyncTrigger|downloadOfflineWindowsForSync/);
  assert.doesNotMatch(android, /SmartMaktabPhoneTransfer|PhoneTransferBridge|exchangeDirectDocSync/);
  assert.doesNotMatch(windowsPreload, /sm:direct-doc-sync|sm:offline/);
  assert.doesNotMatch(cloudUi, /offlinePairingBox|bindOfflinePairingActions|issueOfflineGrantAndBundle/);
});
