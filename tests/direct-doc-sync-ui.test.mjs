import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sidebar = await readFile(new URL('../shared/doc-sidebar.mjs', import.meta.url), 'utf8');

test('local documents exposes the direct USB-tether action on both native clients and explains browser limits', () => {
  assert.match(sidebar, /directSyncPcButton:\s*'[^']+'/);
  assert.match(sidebar, /directSyncPhoneButton:\s*'[^']+'/);
  assert.match(sidebar, /direct\.textContent = desktopBridge \? t\.directSyncPcButton : phoneBridge \? t\.directSyncPhoneButton : t\.directSyncButton/);
  assert.match(sidebar, /directSyncNotSupported:/);
  assert.match(sidebar, /syncBar\.appendChild\(direct\)/);
});

test('the local-doc pane no longer exposes the obsolete file-transfer controls but keeps cloud sync', () => {
  assert.doesNotMatch(sidebar, /smLocalPhone(?:Send|Answer|Receive)/);
  assert.doesNotMatch(sidebar, /phone-transfer-ui\.mjs/);
  assert.match(sidebar, /id = 'smLocalSyncSend'/, 'the separate cloud-upload action remains');
});
