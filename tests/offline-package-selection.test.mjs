import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { signPackage } = require('../native/windows/offline-package-signature.cjs');
const { stagePackage } = require('../native/windows/offline-package-store.cjs');
const { readSelection, selectPackage } = require('../native/windows/offline-package-selection.cjs');

async function fixture(dir, root, version, text, key) {
  const file = join(dir, `${version}-${text}.zip`);
  const py = `
import zipfile, json, hashlib, sys
version, text = sys.argv[2:]
data=text.encode()
manifest={'format':'smartmaktab-web-prototype-v1','version':version,'revision':'0'*40,'files':[{'path':'index.html','size':len(data),'sha256':hashlib.sha256(data).hexdigest()}]}
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED) as z:
 z.writestr('manifest.json',json.dumps(manifest))
 z.writestr('web/index.html',data)
`;
  const result = spawnSync('python3', ['-c', py, file, version, text], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return stagePackage(root, await readFile(file), Buffer.from(JSON.stringify(await signPackage(file, key.privateKey))), key.publicKey);
}

test('selection verifies packages, blocks downgrades and preserves current selection on failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-selection-'));
  try {
    const root = join(dir, 'store'); await mkdir(root);
    const key = generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const old = await fixture(dir, root, '1.0.0', 'old', key);
    const next = await fixture(dir, root, '1.1.0', 'next', key);
    const same = await fixture(dir, root, '1.1.0', 'different', key);
    assert.equal(await readSelection(root, key.publicKey), null);
    assert.equal((await selectPackage(root, old.sha256, key.publicKey)).alreadySelected, false);
    assert.equal((await selectPackage(root, old.sha256, key.publicKey)).alreadySelected, true);
    await selectPackage(root, next.sha256, key.publicKey);
    const pointer = await readFile(join(root, 'selected.json'), 'utf8');
    await assert.rejects(selectPackage(root, old.sha256, key.publicKey), /Older/);
    await assert.rejects(selectPackage(root, same.sha256, key.publicKey), /same version/);
    await assert.rejects(selectPackage(root, '../other', key.publicKey));
    assert.equal(await readFile(join(root, 'selected.json'), 'utf8'), pointer);
    assert.equal((await readSelection(root, key.publicKey)).info.version, '1.1.0');
    await writeFile(join(root, next.sha256, 'package.zip'), 'broken');
    await assert.rejects(readSelection(root, key.publicKey));
    await assert.rejects(selectPackage(root, old.sha256, key.publicKey));
    assert.equal(await readFile(join(root, 'selected.json'), 'utf8'), pointer);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('damaged pointer and an existing lock fail closed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sm-selection-lock-'));
  try {
    const key = generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    await writeFile(join(dir, 'selected.json'), '{}');
    await assert.rejects(readSelection(dir, key.publicKey), /Invalid selection/);
    await mkdir(join(dir, '.selection-lock'));
    await assert.rejects(selectPackage(dir, 'a'.repeat(64), key.publicKey), /busy or requires recovery/);
    assert.equal(await readFile(join(dir, 'selected.json'), 'utf8'), '{}');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
