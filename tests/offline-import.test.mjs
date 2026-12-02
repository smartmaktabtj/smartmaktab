import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { createOfflineImportController } = require('../native/windows/offline-import.cjs');
const makeKey = () => generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

test('unconfigured import fails closed without opening any dialog', async () => {
  let calls = 0;
  const dialog = { showOpenDialog: async () => { calls++; throw new Error('must not open'); } };
  const controller = createOfflineImportController({ dialog, storeRoot: 'unused', trustedPublicKey: null });
  assert.deepEqual(await controller.status(), { available: false, activated: false });
  assert.deepEqual(await controller.run(null), { status: 'not_configured' });
  assert.equal(calls, 0);
});

test('import stages verified files but does not activate or reveal their paths', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-import-'));
  try {
    const zip = join(dir, 'web.zip'), sig = join(dir, 'signature.json'), root = join(dir, 'store');
    const py = `
import zipfile,json,hashlib,sys
body=b'<html>test</html>'
m={'format':'smartmaktab-web-prototype-v1','version':'1.2.3','revision':'0'*40,'files':[{'path':'index.html','size':len(body),'sha256':hashlib.sha256(body).hexdigest()}]}
with zipfile.ZipFile(sys.argv[1],'w') as z:
 z.writestr('manifest.json',json.dumps(m));z.writestr('web/index.html',body)
`;
    const built = spawnSync('python3', ['-c', py, zip], { encoding: 'utf8' });
    assert.equal(built.status, 0, built.stderr);
    const key = makeKey();
    await writeFile(sig, JSON.stringify(await signPackage(zip, key.privateKey)));
    const picks = [zip, sig];
    const dialog = { showOpenDialog: async () => ({ canceled: false, filePaths: [picks.shift()] }) };
    const controller = createOfflineImportController({ dialog, storeRoot: root, trustedPublicKey: key.publicKey });
    const state = await controller.status();
    assert.equal(state.available, true);
    assert.equal(state.activated, false);
    const result = await controller.run(null);
    assert.deepEqual(result, { status: 'staged', version: '1.2.3', alreadyPresent: false, activated: false });
    assert.doesNotMatch(JSON.stringify(result), /sm-import|package\.zip/);
    const list = await readdir(root); assert.equal(list.length, 1); assert.match(list[0], /^[a-f0-9]{64}$/);
    assert.equal((await readFile(join(root, list[0], 'package.zip'))).length, (await readFile(zip)).length);
    let previewDigest = '';
    const previewPicks = [zip, sig];
    const previewController = createOfflineImportController({
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [previewPicks.shift()] }), showMessageBox: async () => ({ response: 1 }) },
      storeRoot: root, trustedPublicKey: key.publicKey, preview: async digest => { previewDigest = digest; },
    });
    assert.deepEqual(await previewController.run(null), { status: 'preview', version: '1.2.3', activated: false });
    assert.equal(previewDigest, list[0]);
    const deniedPicks = [zip, sig];
    let launched = false;
    const deniedController = createOfflineImportController({
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [deniedPicks.shift()] }), showMessageBox: async () => ({ response: 0 }) },
      storeRoot: root, trustedPublicKey: key.publicKey, preview: async () => { launched = true; },
    });
    assert.equal((await deniedController.run(null)).status, 'staged');
    assert.equal(launched, false, 'preview must require explicit confirmation');
    const failingPicks = [zip, sig];
    const failingController = createOfflineImportController({
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [failingPicks.shift()] }), showMessageBox: async () => ({ response: 1 }) },
      storeRoot: root, trustedPublicKey: key.publicKey, preview: async () => { throw Error('private path'); },
    });
    const failed = await failingController.run(null);
    assert.deepEqual(failed, { status: 'preview_failed', version: '1.2.3', activated: false });
    assert.doesNotMatch(JSON.stringify(failed), /private path/);
    const wrong = makeKey(); const badPicks = [zip, sig];
    const rejected = createOfflineImportController({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [badPicks.shift()] }) }, storeRoot: root, trustedPublicKey: wrong.publicKey });
    assert.equal((await rejected.run(null)).status, 'invalid_or_unavailable');
    assert.deepEqual(await readdir(root), list);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('cancel and simultaneous imports do not change the store', async () => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const key = makeKey();
  const controller = createOfflineImportController({ dialog: { showOpenDialog: () => wait }, storeRoot: 'unused', trustedPublicKey: key.publicKey });
  const pending = controller.run(null);
  assert.equal((await controller.run(null)).status, 'busy');
  release({ canceled: true, filePaths: [] });
  assert.equal((await pending).status, 'cancelled');
});
